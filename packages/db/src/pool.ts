import { createLogger, type Logger } from "@backcast/core";
import pg from "pg";

/** The logger the db package writes to when a caller passes none. */
export const dbLog = createLogger({ fields: { service: "db" } });

/**
 * A connection pool whose idle connections may end without taking the process down. Postgres
 * restarting, a failover, or a proxy closing a quiet connection ends an idle client, and the pool
 * re-emits that as an `error` event: with no listener, Node throws it as an uncaught exception and
 * web or the worker exits. The pool has already dropped that client and opens a new one when it
 * next needs one, so the error is logged (its code and message, never the connection string) and
 * work carries on.
 */
export function guardedPool(config: pg.PoolConfig, name: string, log: Logger = dbLog): pg.Pool {
  const pool = new pg.Pool(config);
  pool.on("error", (error: Error & { code?: string }) => {
    log.warn("an idle database connection ended; the pool opens a new one when it needs one", {
      pool: name,
      code: error.code ?? null,
      error: error.message,
    });
  });
  return pool;
}
