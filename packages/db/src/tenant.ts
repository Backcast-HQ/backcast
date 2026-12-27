import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Logger } from "@backcast/core";
import { auditTx, type AuditContext } from "./audit.ts";
import { guardedPool } from "./pool.ts";

export type Database = NodePgDatabase;
/** A transaction that has the workspace (or user) setting applied. Only exists inside a callback. */
export type ScopedTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string, what: string): void {
  if (!UUID.test(value)) throw new Error(`${what} must be a UUID`);
}

/**
 * The only way app code reaches tenant data (ADR 0001). Each call opens a transaction, sets
 * `app.workspace_id` for that transaction only, and hands the callback a client that is valid
 * inside it. RLS policies read the setting, so a query can't see another workspace even if it
 * forgets a filter. There is deliberately no method that returns an unscoped client.
 */
export class TenantDatabase {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /**
   * Runs `fn` inside the workspace. With `audit`, changes it makes are written to the workspace's
   * audit log as that actor's (ADR 0061); without, none are. Ask the audit gate for it before
   * calling, never inside.
   */
  async withWorkspace<T>(
    workspaceId: string,
    fn: (tx: ScopedTx) => Promise<T>,
    options: { audit?: AuditContext | null | undefined } = {},
  ): Promise<T> {
    assertUuid(workspaceId, "workspaceId");
    const { audit } = options;
    if (audit && audit.workspaceId !== workspaceId) {
      throw new Error("the audit context is another workspace's");
    }
    return this.#db.transaction(async (tx) => {
      if (audit) auditTx(tx, audit);
      await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
      return fn(tx);
    });
  }

  /**
   * Scoped to a workspace and to one person in it, for rows private to that person (the
   * assistant's conversations, ADR 0024): their policies check both settings. With app.user_id
   * set, the person's own memberships in other workspaces are visible too (own_memberships), so
   * read only the private tables here, never memberships.
   */
  async withWorkspaceUser<T>(
    workspaceId: string,
    userId: string,
    fn: (tx: ScopedTx) => Promise<T>,
  ): Promise<T> {
    assertUuid(workspaceId, "workspaceId");
    assertUuid(userId, "userId");
    return this.#db.transaction(async (tx) => {
      await tx.execute(
        sql`select set_config('app.workspace_id', ${workspaceId}, true), set_config('app.user_id', ${userId}, true)`,
      );
      return fn(tx);
    });
  }

  /** For tables keyed by user rather than workspace (memberships lookup before a workspace is chosen). */
  async withUser<T>(userId: string, fn: (tx: ScopedTx) => Promise<T>): Promise<T> {
    assertUuid(userId, "userId");
    return this.#db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      return fn(tx);
    });
  }
}

/**
 * Drizzle wraps driver errors ("Failed query: ..."); the Postgres error, with its SQLSTATE `code`,
 * is the `cause`. Use this to branch on codes such as 42501 (insufficient privilege, which is also
 * what an RLS `WITH CHECK` violation raises).
 */
export function postgresError(error: unknown): { code?: string; message: string } | undefined {
  let current: unknown = error;
  while (current instanceof Error) {
    if ("code" in current && typeof current.code === "string") {
      return { code: current.code, message: current.message };
    }
    current = current.cause;
  }
  return undefined;
}

export interface Connection {
  tenant: TenantDatabase;
  close: () => Promise<void>;
}

/** Connect as the app role (`backcast_app`: no BYPASSRLS, owns no tables). */
export function connect(
  connectionString: string,
  options: { max?: number; log?: Logger } = {},
): Connection {
  const pool = guardedPool({ connectionString, max: options.max ?? 10 }, "app", options.log);
  return { tenant: new TenantDatabase(drizzle(pool)), close: () => pool.end() };
}

/** Opens one connection, runs `select 1`, and closes it. For startup checks. */
export async function ping(connectionString: string): Promise<void> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("select 1");
  } finally {
    await client.end();
  }
}
