import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { Logger } from "@backcast/core";
import { auditTx, type AuditContext } from "./audit.ts";
import { guardedPool } from "./pool.ts";
import type { MembershipRole } from "./schema/tenancy.ts";

export type Database = NodePgDatabase;
/** A transaction that has the workspace (or user) setting applied. Only exists inside a callback. */
export type ScopedTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value: string, what: string): void {
  if (!UUID.test(value)) throw new Error(`${what} must be a UUID`);
}

function checkAudit(audit: AuditContext | null | undefined, workspaceId: string): void {
  if (audit && audit.workspaceId !== workspaceId) {
    throw new Error("the audit context is another workspace's");
  }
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
    checkAudit(audit, workspaceId);
    return this.#db.transaction(async (tx) => {
      if (audit) auditTx(tx, audit);
      await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
      return fn(tx);
    });
  }

  /**
   * As one member of the workspace: `fn` reads only the brands their membership gives (ADR 0060).
   * RLS holds every brand-owned table to them, and to none at all if their scope were ever left
   * unset. `fn` is given null for someone who isn't a member, who reads no brand either; use
   * `withMember` (members.ts), which refuses them. `audit` as for withWorkspace.
   */
  async withMembership<T>(
    workspaceId: string,
    userId: string,
    fn: (tx: ScopedTx, member: Membership | null) => Promise<T>,
    options: { hold?: boolean; audit?: AuditContext | null | undefined } = {},
  ): Promise<T> {
    assertUuid(workspaceId, "workspaceId");
    assertUuid(userId, "userId");
    checkAudit(options.audit, workspaceId);
    return this.#db.transaction(async (tx) => {
      if (options.audit) auditTx(tx, options.audit);
      await tx.execute(
        sql`select set_config('app.workspace_id', ${workspaceId}, true), set_config('app.member_id', ${userId}, true)`,
      );
      return fn(tx, await enterMembership(tx, workspaceId, userId, options.hold === true));
    });
  }

  /**
   * As a member (withMembership), and also for rows private to that person (the assistant's
   * conversations, ADR 0024): their policies check app.user_id too. With it set, the person's own
   * memberships in other workspaces are visible (own_memberships), so read only the private tables
   * here, never memberships.
   */
  async withWorkspaceUser<T>(
    workspaceId: string,
    userId: string,
    fn: (tx: ScopedTx) => Promise<T>,
  ): Promise<T> {
    return this.withMembership(workspaceId, userId, async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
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

/** What a membership gives: a role, and every brand (null) or only the brands listed. */
export interface Membership {
  role: MembershipRole;
  brandIds: string[] | null;
}

/**
 * Reads the member's role and brands and, in the same statement, sets app.brand_ids and
 * app.member_role from what it read, so there's no step between them to forget. app.member_id is
 * already set: until this row is found, and for good if it isn't, RLS shows the transaction no brand
 * (app_all_brands, 0122) and only what a client sees (app_is_client, 0123).
 *
 * `hold` keeps the membership as it is until the transaction ends: someone changing the person's
 * role or brands, or removing them, waits, and then revokes what this transaction made.
 */
async function enterMembership(
  tx: ScopedTx,
  workspaceId: string,
  userId: string,
  hold: boolean,
): Promise<Membership | null> {
  const mine = sql`m.workspace_id = ${workspaceId} and m.user_id = ${userId}`;
  let held = 0;
  if (hold) {
    // Postgres applies the policies on updating to a row lock too, and to someone with no role yet
    // they read as to a client, who may change no membership: the lock would find no row, and say
    // nothing. So as a member for this one statement, still with no brands; the read below sets
    // the real role.
    await tx.execute(sql`select set_config('app.member_role', 'member', true)`);
    // The workspace first: the order team.ts sets down.
    await tx.execute(sql`select 1 from workspaces where id = ${workspaceId} for key share`);
    held =
      (await tx.execute(sql`select 1 from memberships m where ${mine} for share`)).rowCount ?? 0;
  }
  // `offset 0` keeps the read in a step of its own, below the set_config that uses it.
  const { rows } = await tx.execute<{
    role: MembershipRole;
    all_brands: boolean;
    brand_ids: string[];
  }>(sql`
    select s.role, s.all_brands, s.brand_ids,
      set_config('app.brand_ids', case when s.all_brands then '*' else s.brand_ids::text end, true),
      set_config('app.member_role', s.role, true)
    from (
      select m.role, m.all_brands, array(
        select b.brand_id from membership_brands b
        where b.workspace_id = m.workspace_id and b.user_id = m.user_id
      ) as brand_ids
      from memberships m where ${mine} offset 0
    ) s`);
  const row = rows[0];
  if (row && hold && held !== 1) throw new Error("the membership wasn't held");
  return row ? { role: row.role, brandIds: row.all_brands ? null : row.brand_ids } : null;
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
