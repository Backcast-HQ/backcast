// Calls to Recharge's API, version 2021-11 (V2): https://developer.rechargepayments.com/2021-11/.
// A login is a store's API token, made by the merchant in the Recharge admin with read scopes only,
// sent in the X-Recharge-Access-Token header. Neither the token nor a URL is ever logged.

import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API_BASE = "https://api.rechargeapps.com";
/** Recharge treats 2021-11 as V2. */
export const API_VERSION = "2021-11";
/** The most a list returns in one page. */
export const PAGE_SIZE = 250;

export const credentialsSchema = z.object({
  /** The store's API token, from Tools and apps, then API tokens, in the Recharge admin. */
  apiToken: z.string().trim().min(1),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface CallContext {
  credentials: Credentials;
  http: (request: Request) => Promise<Response>;
  signal: AbortSignal;
}

/**
 * Recharge's bucket per token holds 40 calls and leaks 2 a second, so the connector sends at most
 * 2 a second per token, across every stream and connection using it. Tests set the interval to 0.
 */
export const PACING = {
  intervalMs: 500,
  /** A 429 waits at least this long before the same call is sent again (Recharge's advice). */
  retryAfter429Ms: 2000,
};
/** 429s in a row for one call before the run gives up and the runner retries it later. */
const MAX_429_RETRIES = 5;

// When each token may next send, by a digest of the token so the map never holds one.
const nextSendAt = new Map<string, number>();

async function tokenKey(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Buffer.from(digest).toString("hex");
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** Waits for this token's turn, so its calls are at least `PACING.intervalMs` apart. */
async function pace(ctx: CallContext): Promise<void> {
  if (PACING.intervalMs <= 0) return;
  const key = await tokenKey(ctx.credentials.apiToken);
  const now = Date.now();
  const at = Math.max(now, nextSendAt.get(key) ?? 0);
  nextSendAt.set(key, at + PACING.intervalMs);
  await sleep(at - now, ctx.signal);
}

const errorBody = z
  .object({
    errors: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    error: z.string().optional(),
  })
  .loose();

/** A short reason from Recharge's error body, never its whole text. */
function reason(status: number, text: string): string {
  let detail = "";
  try {
    const parsed = errorBody.safeParse(JSON.parse(text));
    if (parsed.success) {
      const { errors, error } = parsed.data;
      detail =
        typeof errors === "string"
          ? errors
          : errors
            ? Object.keys(errors).join(", ")
            : (error ?? "");
    }
  } catch {
    // Not JSON: the status says enough.
  }
  return `Recharge ${status}${detail ? `: ${detail.slice(0, 200)}` : ""}`;
}

/** Sorts a failed call into an SDK error. */
export function rechargeError(status: number, text: string, retryAfter: string | null): Error {
  const summary = reason(status, text);
  // A token Recharge doesn't accept, or one past its expiry: only a new token mends it.
  if (status === 401) {
    return new ReauthRequiredError(`${summary}. Make a new API token in Recharge and paste it`);
  }
  // A scope the token lacks.
  if (status === 403) return new AccessDeniedError(summary);
  if (status === 429) {
    const after = Number(retryAfter);
    return new RateLimitedError(summary, Number.isFinite(after) && after >= 2 ? after : 2);
  }
  if (status >= 500 || status === 408) return new TransientError(summary);
  return new PermanentError(summary);
}

/**
 * One GET, paced and authorized, as parsed JSON. A 429 sleeps at least two seconds and is sent
 * again, a few times, before it's left to the runner.
 */
export async function rechargeGet(
  ctx: CallContext,
  path: string,
  params: Readonly<Record<string, string>>,
  what: string,
): Promise<unknown> {
  const url = new URL(`${API_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let attempt = 0; ; attempt++) {
    await pace(ctx);
    let res: Response;
    try {
      res = await ctx.http(
        new Request(url, {
          headers: {
            "X-Recharge-Access-Token": ctx.credentials.apiToken.trim(),
            "X-Recharge-Version": API_VERSION,
            Accept: "application/json",
          },
          signal: ctx.signal,
        }),
      );
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      throw new TransientError(`Recharge ${what} failed: ${(error as Error).name}`);
    }
    const text = await res.text();
    if (res.ok) {
      try {
        return JSON.parse(text);
      } catch {
        throw new TransientError(
          `Recharge ${what} returned ${res.status} with a body that isn't JSON`,
        );
      }
    }
    const error = rechargeError(res.status, text, res.headers.get("retry-after"));
    if (error instanceof RateLimitedError && attempt < MAX_429_RETRIES) {
      const wait = Math.max(PACING.retryAfter429Ms, (error.retryAfterSeconds ?? 0) * 1000);
      await sleep(PACING.retryAfter429Ms > 0 ? wait : 0, ctx.signal);
      continue;
    }
    throw error;
  }
}

const page = z.object({ next_cursor: z.string().nullable().optional() }).loose();

/**
 * Every object of a list, a page at a time. The first request carries the filters; each later one
 * only the cursor and limit, as Recharge requires.
 */
export async function* listAll(
  ctx: CallContext,
  path: string,
  key: string,
  filters: Readonly<Record<string, string>>,
  what: string,
): AsyncGenerator<unknown> {
  let params: Record<string, string> = { ...filters, limit: String(PAGE_SIZE) };
  const seen = new Set<string>();
  for (;;) {
    const body = await rechargeGet(ctx, path, params, what);
    const parsed = page.safeParse(body);
    const items = (body as Record<string, unknown> | null)?.[key];
    // Anything but a list fails: read as no rows, a load could replace real ones with nothing.
    if (!parsed.success || !Array.isArray(items)) {
      throw new PermanentError(`Recharge answered ${what} in an unknown shape`);
    }
    yield* items;
    const next = parsed.data.next_cursor;
    if (!next) return;
    if (seen.has(next)) throw new PermanentError(`Recharge repeated a cursor listing ${what}`);
    seen.add(next);
    params = { cursor: next, limit: String(PAGE_SIZE) };
  }
}

/** The scopes the connector reads with, and nothing more. */
export const REQUIRED_SCOPES = ["read_subscriptions", "read_orders", "read_store"] as const;

const tokenInformation = z.object({
  token_information: z
    .object({
      scopes: z.array(z.string()),
      expires_at: z.string().nullable().optional(),
    })
    .loose(),
});

export interface TokenInfo {
  scopes: string[];
  /** ISO instant the token stops working, or null when it never expires. */
  expiresAt: string | null;
}

/** A Recharge timestamp, which must carry its offset, as an ISO instant; null when empty. */
export function instantOf(raw: unknown, what: string): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !/(Z|[+-]\d{2}:?\d{2})$/.test(raw)) {
    // The reference doesn't state a zone (ADR 0048): a time without an offset isn't guessed at.
    throw new PermanentError(`Recharge sent ${what} without a time zone offset`);
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new PermanentError(`Recharge sent ${what} that isn't a time`);
  return new Date(ms).toISOString();
}

/**
 * The token's scopes and expiry, after checking them (ADR 0048): every read scope the connector
 * needs, no write scope, and not expired. A token that has expired needs a new one pasted.
 */
export async function checkedToken(ctx: CallContext, now = new Date()): Promise<TokenInfo> {
  const parsed = tokenInformation.safeParse(
    await rechargeGet(ctx, "/token_information", {}, "token information"),
  );
  if (!parsed.success)
    throw new PermanentError("Recharge answered token information in an unknown shape");
  const { scopes, expires_at } = parsed.data.token_information;
  const expiresAt = instantOf(expires_at, "the token's expiry");
  if (expiresAt !== null && Date.parse(expiresAt) <= now.getTime()) {
    throw new ReauthRequiredError(
      "This Recharge API token has expired. Make a new one in Recharge and paste it",
    );
  }
  const writes = scopes.filter((s) => s.startsWith("write_"));
  if (writes.length > 0) {
    throw new PermanentError(
      `This Recharge API token can make changes (${writes.join(", ")}). Make one with read access only: ${REQUIRED_SCOPES.join(", ")}`,
    );
  }
  const missing = REQUIRED_SCOPES.filter((s) => !scopes.includes(s));
  if (missing.length > 0) {
    throw new PermanentError(
      `This Recharge API token lacks ${missing.join(", ")}. Make one with read access to ${REQUIRED_SCOPES.join(", ")}`,
    );
  }
  return { scopes, expiresAt };
}

const storeBody = z.object({
  store: z
    .object({
      id: z.union([z.number().int(), z.string().regex(/^[0-9]{1,30}$/)]).transform(String),
      name: z.string().nullable().optional(),
      domain: z.string().nullable().optional(),
      currency: z.string().regex(/^[A-Z]{3}$/),
      timezone: z.object({ iana_name: z.string().min(1) }).loose(),
      external_platform: z.string().nullable().optional(),
    })
    .loose(),
});

export interface Store {
  id: string;
  name: string;
  currency: string;
  /** The store's IANA zone, kept for reference: days are the brand's (ADR 0048). */
  timeZone: string;
}

/** The token's store. */
export async function readStore(ctx: CallContext): Promise<Store> {
  const parsed = storeBody.safeParse(await rechargeGet(ctx, "/store", {}, "store"));
  if (!parsed.success) throw new PermanentError("Recharge answered the store in an unknown shape");
  const s = parsed.data.store;
  return {
    id: s.id,
    name: s.name?.trim() || s.domain?.trim() || `Recharge store ${s.id}`,
    currency: s.currency,
    timeZone: s.timezone.iana_name,
  };
}
