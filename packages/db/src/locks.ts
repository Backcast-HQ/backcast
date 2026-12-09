// Postgres advisory locks, for work that must run one at a time across every app process.
// Session-level locks: the URL must reach Postgres directly or through a session-mode pooler. A
// transaction-mode pooler could run the lock and the unlock on different server connections.
import pg from "pg";

/**
 * The lock that serializes account creation, so the check that decides whether an email may sign
 * up (the first person sets up the install) and the insert of that user can't interleave.
 * A fixed key ("tipp" in hex, then 1), chosen once. Never reuse it for anything else.
 */
export const SIGN_UP_LOCK_KEY = 0x7469_7070_0001;

export interface AdvisoryLockOptions {
  /** Longest wait for another process to release the lock, in ms. Default 10 seconds. */
  timeoutMs?: number;
  /** Longest wait for this process's lock connection, which callers share in turn. Default 30 s. */
  connectTimeoutMs?: number;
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
  /** Runs `fn` while holding the lock, and releases it however `fn` ends. */
  run<T>(fn: () => Promise<T>): Promise<T>;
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
  const pool = new pg.Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: options.connectTimeoutMs ?? 30_000,
  });
  // An idle connection that drops is replaced on next use; without a listener it would crash.
  pool.on("error", () => {});
  const id = String(key);

  async function acquire(): Promise<HeldLock> {
    const client = await pool.connect();
    let held = false;
    let released = false;
    // The connection sits idle while the work runs, and a pooled client in use has no error
    // listener of its own: an error with none would crash the process.
    const onError = () => {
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
      await client.query("select pg_advisory_lock($1::bigint)", [id]);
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
          await client.query("select pg_advisory_unlock($1::bigint)", [id]);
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
        return await fn();
      } finally {
        await lock.release();
      }
    },
    close: () => pool.end(),
  };
}
