// Postgres advisory locks, for work that must run one at a time across every app process.
// Session-level locks: the URL must reach Postgres directly or through a session-mode pooler. A
// transaction-mode pooler could run the lock and the unlock on different server connections.
import type { Logger } from "@backcast/core";
import { dbLog, guardedPool } from "./pool.ts";

/**
 * The lock that serializes account creation, so the check that decides whether an email may sign
 * up (the first person sets up the install) and the insert of that user can't interleave.
 * A fixed key ("tipp" in hex, then 1), chosen once. Never reuse it for anything else.
 */
export const SIGN_UP_LOCK_KEY = 0x7469_7070_0001;

/**
 * The lock between warehouse writes and data retention (ADR 0025): syncs and the demo load hold it
 * shared while they write, and the retention job takes it alone, without waiting (`tryRun`), while
 * it drops months.
 */
export const RETENTION_LOCK_KEY = 0x7469_7070_0002;

/**
 * The lock that keeps demo loads to one at a time across every worker: a retry of the demo job
 * waits here for a load still running, then finds the demo loaded.
 */
export const DEMO_LOAD_LOCK_KEY = 0x7469_7070_0003;

export interface AdvisoryLockOptions {
  /** Longest wait for another process to release the lock, in ms. Default 10 seconds. */
  timeoutMs?: number;
  /** Longest wait for this process's lock connection, which callers share in turn. Default 30 s. */
  connectTimeoutMs?: number;
  /**
   * Shared mode: any number of holders at once, each on its own connection (up to `connections`
   * in this process), and none while someone holds it alone. Postgres queues a shared request
   * behind a waiting exclusive one, so shared holders can't keep an exclusive one out for ever.
   */
  shared?: boolean;
  /** Connections, so holders in this process, at most. Default 1; shared locks want more. */
  connections?: number;
  /** Where a lock connection that ends, idle or while held, is logged. The core logger by default. */
  log?: Logger;
}

export interface HeldLock {
  /**
   * False once the lock's connection has failed. Postgres releases a session's locks when it
   * ends, so from then on the work is no longer serialized.
   */
  readonly held: boolean;
  /** Releases the lock. Safe to call more than once. */
  release(): Promise<void>;
}

export interface AdvisoryLock {
  /** Waits for the lock and takes it. Call `release` on the result however the work ends. */
  acquire(): Promise<HeldLock>;
  /**
   * Runs `fn` while holding the lock, and releases it however `fn` ends. `fn` gets the held lock,
   * to check it's still held before each step that relies on it.
   */
  run<T>(fn: (lock: HeldLock) => Promise<T>): Promise<T>;
  /**
   * Runs `fn` only if the lock is free now, never waiting for it, so a caller that wants it alone
   * doesn't make shared holders queue behind its wait. `ran` says whether it did.
   */
  tryRun<T>(fn: (lock: HeldLock) => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }>;
  close(): Promise<void>;
}

/**
 * A session-level advisory lock on one dedicated connection: `acquire` takes the lock on that
 * connection and holds it while the work runs on any other connection. Its pool has a single
 * connection, so callers in this process queue for it in memory without using up the pool the
 * work reads and writes through, and the lock itself makes other processes wait.
 */
export function advisoryLock(
  url: string,
  key: number,
  options: AdvisoryLockOptions = {},
): AdvisoryLock {
  if (!Number.isSafeInteger(key)) throw new Error("an advisory lock key is a safe integer");
  const timeoutMs = options.timeoutMs ?? 10_000;
  const shared = options.shared ?? false;
  const [lockFn, tryFn, unlockFn] = shared
    ? ["pg_advisory_lock_shared", "pg_try_advisory_lock_shared", "pg_advisory_unlock_shared"]
    : ["pg_advisory_lock", "pg_try_advisory_lock", "pg_advisory_unlock"];
  const log = options.log ?? dbLog;
  // An idle connection that drops is logged and replaced on next use (guardedPool).
  const pool = guardedPool(
    {
      connectionString: url,
      max: options.connections ?? 1,
      connectionTimeoutMillis: options.connectTimeoutMs ?? 30_000,
      // A lock connection sits idle while the work runs. Keepalives from 30 seconds stop a NAT or
      // load balancer dropping it quietly, and make a dead one fail (and `held` turn false) in
      // minutes, not the operating system's default two hours.
      keepAlive: true,
      keepAliveInitialDelayMillis: 30_000,
    },
    "advisory-lock",
    log,
  );
  const id = String(key);

  async function acquire(): Promise<HeldLock>;
  async function acquire(noWait: true): Promise<HeldLock | null>;
  async function acquire(noWait = false): Promise<HeldLock | null> {
    const client = await pool.connect();
    let held = false;
    let released = false;
    // The connection sits idle while the work runs, and a pooled client in use has no error
    // listener of its own: an error with none would crash the process.
    const onError = (error: Error & { code?: string }) => {
      if (held) {
        log.warn(
          "an advisory lock's connection ended while held; the work is no longer serialized",
          {
            pool: "advisory-lock",
            key: id,
            code: error.code ?? null,
            error: error.message,
          },
        );
      }
      held = false;
    };
    client.on("error", onError);
    const done = (destroy: boolean) => {
      client.off("error", onError);
      client.release(destroy);
    };
    try {
      // A wait past this fails with lock_not_available (55P03) instead of hanging.
      await client.query(`set lock_timeout = ${Math.floor(timeoutMs)}`);
      // The server probes this idle session too, so if this process dies or its network goes, the
      // server ends the session, and with it the lock, in about a minute rather than hours.
      await client.query(
        "set tcp_keepalives_idle = 30; set tcp_keepalives_interval = 10; set tcp_keepalives_count = 3",
      );
      // Keepalives aren't read while a session waits for a lock: this has the server check the
      // client is still there every ten seconds while it waits, so a dead process's queued request
      // doesn't hold up syncs until its lock_timeout. Postgres 14+, and only where the platform
      // supports it; elsewhere the wait is bounded by lock_timeout alone.
      try {
        await client.query("set client_connection_check_interval = '10s'");
      } catch {
        // Not supported here.
      }
      if (noWait) {
        const got = await client.query<{ got: boolean }>(`select ${tryFn}($1::bigint) as got`, [
          id,
        ]);
        if (got.rows[0]?.got !== true) {
          done(false);
          return null;
        }
      } else {
        await client.query(`select ${lockFn}($1::bigint)`, [id]);
      }
      held = true;
    } catch (error) {
      done(true);
      throw error;
    }
    return {
      get held() {
        return held;
      },
      async release() {
        if (released) return;
        released = true;
        // If the unlock fails, drop the connection: ending the session releases its locks.
        try {
          if (!held) throw new Error("lock connection lost");
          await client.query(`select ${unlockFn}($1::bigint)`, [id]);
          done(false);
        } catch {
          done(true);
        }
      },
    };
  }

  return {
    acquire,
    async run(fn) {
      const lock = await acquire();
      try {
        return await fn(lock);
      } finally {
        await lock.release();
      }
    },
    async tryRun(fn) {
      const lock = await acquire(true);
      if (!lock) return { ran: false };
      try {
        return { ran: true, value: await fn(lock) };
      } finally {
        await lock.release();
      }
    },
    close: () => pool.end(),
  };
}
