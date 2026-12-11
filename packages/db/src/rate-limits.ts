// Fixed-window attempt limits that every web process shares (migration 0048): each hit is one
// atomic upsert on the key's row, so two replicas behind a load balancer count against one
// allowance, and parallel hits can't both take the last attempt. Keys are stored as an HMAC with
// the install's secret, never as the address or email they're made from.
import { createHmac, hkdfSync } from "node:crypto";
import { and, eq, lte, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { rateLimits } from "./schema/rate-limits.ts";

/** One limit: how many attempts a key may make in each fixed window. */
export interface RateLimitSpec {
  /** Names the limit, such as `sign-in:client`. Each scope counts its keys apart. */
  scope: string;
  /** Attempts allowed per key in one window. */
  limit: number;
  windowMs: number;
}

/**
 * Counts attempts per key in fixed windows. Every method takes the time as epoch milliseconds,
 * defaulting to now, so tests can move the clock.
 */
export interface RateLimiter {
  /**
   * Counts an attempt. Returns 0 if it's allowed, or the seconds until the key may try again. A
   * refused attempt doesn't count, so it doesn't push the window out.
   */
  hit(key: string, now?: number): Promise<number>;
  /** Seconds until the key may try again, or 0 if it may now. Counts nothing. */
  wait(key: string, now?: number): Promise<number>;
  /** Forgets a key, after a successful sign-in. */
  reset(key: string): Promise<void>;
}

/** A key's row: its count in the current window, and when the window ends. */
export interface RateLimitWindow {
  count: number;
  expiresAt: Date;
}

/** The rate_limits table, as the system role reaches it (SystemDatabase.rateLimits). */
export interface RateLimitStore {
  /**
   * Adds one to the key's count, starting a new window at `now` if there's none or it has ended,
   * in one statement. Stops at limit + 1, so a refused key's count stays bounded.
   */
  count(key: string, limit: number, windowMs: number, now: Date): Promise<RateLimitWindow>;
  /** The key's window, ended or not, or null if it has none. */
  window(key: string): Promise<RateLimitWindow | null>;
  forget(key: string): Promise<void>;
  /** Deletes rows whose window ended by `now`. Returns how many. */
  sweep(now: Date): Promise<number>;
}

/** Rows deleted per statement by a sweep. */
const SWEEP_BATCH = 1000;

export function rateLimitStore(db: NodePgDatabase): RateLimitStore {
  return {
    async count(key, limit, windowMs, now) {
      const ended = sql`${rateLimits.expiresAt} <= ${now}`;
      const [row] = await db
        .insert(rateLimits)
        .values({ key, windowStart: now, expiresAt: new Date(now.getTime() + windowMs), count: 1 })
        .onConflictDoUpdate({
          target: rateLimits.key,
          set: {
            count: sql`case when ${ended} then 1 else least(${rateLimits.count} + 1, ${limit + 1}) end`,
            windowStart: sql`case when ${ended} then excluded.window_start else ${rateLimits.windowStart} end`,
            expiresAt: sql`case when ${ended} then excluded.expires_at else ${rateLimits.expiresAt} end`,
          },
        })
        .returning({ count: rateLimits.count, expiresAt: rateLimits.expiresAt });
      if (!row) throw new Error("rate limit upsert returned no row");
      return row;
    },
    async window(key) {
      const [row] = await db
        .select({ count: rateLimits.count, expiresAt: rateLimits.expiresAt })
        .from(rateLimits)
        .where(eq(rateLimits.key, key));
      return row ?? null;
    },
    async forget(key) {
      await db.delete(rateLimits).where(eq(rateLimits.key, key));
    },
    async sweep(now) {
      let total = 0;
      for (;;) {
        const ended = db
          .select({ key: rateLimits.key })
          .from(rateLimits)
          .where(lte(rateLimits.expiresAt, now))
          .limit(SWEEP_BATCH);
        // The time again on the delete itself: a row a hit renewed since the select read it is
        // checked again against this, and kept.
        const done = await db
          .delete(rateLimits)
          .where(and(sql`${rateLimits.key} in (${ended})`, lte(rateLimits.expiresAt, now)));
        total += done.rowCount ?? 0;
        if ((done.rowCount ?? 0) < SWEEP_BATCH) return total;
      }
    },
  };
}

/** The HMAC key for limiter keys, derived from the install's secret for this use alone. */
function keyFor(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), "backcast:rate-limits:v1", 32));
}

/**
 * The key a limiter is given, as an HMAC with a key derived from `secret`, so whatever stores it
 * never holds an address or email. The same key and scope always give the same result.
 */
export function rateLimitKey(secret: string, scope: string, key: string): string {
  return createHmac("sha256", keyFor(secret)).update(`${scope}\n${key}`).digest("base64url");
}

/** `limiter`, given each key as an HMAC with `secret` (rateLimitKey) in place of the key itself. */
export function hashedKeys(limiter: RateLimiter, scope: string, secret: string): RateLimiter {
  const derived = keyFor(secret);
  const hash = (key: string) =>
    createHmac("sha256", derived).update(`${scope}\n${key}`).digest("base64url");
  return {
    hit: (key, now) => limiter.hit(hash(key), now),
    wait: (key, now) => limiter.wait(hash(key), now),
    reset: (key) => limiter.reset(hash(key)),
  };
}

/** How often, at most, hits through one store delete ended windows. */
export const RATE_LIMIT_SWEEP_MS = 5 * 60_000;
const lastSweep = new WeakMap<RateLimitStore, number>();

/** Deletes ended windows now and then, as hits arrive, without holding the hit up or failing it. */
function sweepNowAndThen(store: RateLimitStore, now: number): void {
  if (now - (lastSweep.get(store) ?? -Infinity) < RATE_LIMIT_SWEEP_MS) return;
  lastSweep.set(store, now);
  store.sweep(new Date(now)).catch(() => undefined);
}

const secondsUntil = (end: Date, now: number) => Math.ceil((end.getTime() - now) / 1000);

/**
 * A limiter that counts in Postgres, shared by every process on the database. Keys are stored as
 * `<scope>:<HMAC of the key with secret>`. Times come from this process's clock, so web replicas
 * should keep theirs in sync (NTP, as any server does).
 */
export function postgresRateLimiter(
  store: RateLimitStore,
  spec: RateLimitSpec,
  secret: string,
): RateLimiter {
  if (!secret) throw new Error("a rate limiter needs a secret to hash its keys");
  const row = (key: string) => `${spec.scope}:${key}`;
  const counted: RateLimiter = {
    async hit(key, now = Date.now()) {
      const w = await store.count(row(key), spec.limit, spec.windowMs, new Date(now));
      sweepNowAndThen(store, now);
      return w.count <= spec.limit ? 0 : secondsUntil(w.expiresAt, now);
    },
    async wait(key, now = Date.now()) {
      const w = await store.window(row(key));
      if (!w || w.expiresAt.getTime() <= now || w.count < spec.limit) return 0;
      return secondsUntil(w.expiresAt, now);
    },
    reset: (key) => store.forget(row(key)),
  };
  return hashedKeys(counted, spec.scope, secret);
}
