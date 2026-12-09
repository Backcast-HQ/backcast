// Named tasks that must see every workspace, run as backcast_system (BYPASSRLS, ADR 0001). Each is a
// method here, never a general query, so what crosses the tenant boundary is easy to review.
import type { TargetVisibility } from "./schema/goals.ts";
import { and, eq, isNull, lt, max, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { parseApiKey, secretMatches } from "./api-keys.ts";
import { jobs, JOBS_SCHEMA } from "./jobs.ts";
import { apiKeys } from "./schema/api-keys.ts";
import { queryLogs } from "./schema/query-logs.ts";
import { clients } from "./schema/tenancy.ts";
import { fxRates } from "./schema/wh.ts";

export interface DueSync {
  workspaceId: string;
  connectionId: string;
}

export interface DueSyncOptions {
  /** Providers the worker has a connector for; others are never due. */
  providers: readonly string[];
  /** A connection is due when its oldest stream last succeeded longer ago than this. */
  everyMinutes: number;
  /** At most this many connections per workspace per pass, so one agency can't crowd out others. */
  perWorkspace: number;
  limit: number;
}

export interface FxRateRow {
  date: string;
  base: string;
  quote: string;
  rate: string;
  source: string;
}

/** Who a valid API key speaks for. */
export interface ApiKeyIdentity {
  workspaceId: string;
  keyId: string;
  /** Null: every client in the workspace. */
  clientId: string | null;
  /** Which targets its queries may return (ADR 0011). */
  targetVisibility: TargetVisibility;
}

/** last_used_at is written at most this often per key, so busy keys don't write on every call. */
const LAST_USED_EVERY_MS = 60_000;

export interface SystemDatabase {
  /**
   * The workspace and client scope of a presented API key, or null when it isn't a key, isn't
   * known, is revoked, or its secret doesn't match. Never says which.
   */
  authenticateApiKey(token: string): Promise<ApiKeyIdentity | null>;
  /**
   * Connections due a sync, fairest first: each workspace's most overdue connection, then each
   * one's second, and so on. Never due: disabled connections, ones waiting for a person to
   * reconnect, ones whose every stream is waiting out a quota, failing ones still backing off
   * (2^failures minutes, up to `everyMinutes`), and ones with a sync already queued or running.
   * Needs the jobs schema (installed by the migrate step).
   */
  dueSyncs(opts: DueSyncOptions): Promise<DueSync[]>;
  /** The latest day a source has rates for, or null if it has none. */
  fxRatesThrough(source: string): Promise<string | null>;
  /**
   * Writes daily FX reference rates, replacing any already stored for the same day and pair, in
   * one transaction. Returns how many rows were written.
   */
  saveFxRates(rows: readonly FxRateRow[]): Promise<number>;
  /** Deletes query log rows made before this time, in every workspace. Returns how many. */
  sweepQueryLogs(before: Date): Promise<number>;
  close(): Promise<void>;
}

/** Rows per insert: five parameters each, well under Postgres's 65535 parameter limit. */
const FX_BATCH = 2000;
/** Query log rows deleted per statement. */
const SWEEP_BATCH = 10_000;

export function systemDatabase(url: string, options: { max?: number } = {}): SystemDatabase {
  const pool = new pg.Pool({ connectionString: url, max: options.max ?? 2 });
  const db = drizzle(pool);
  return {
    async authenticateApiKey(token) {
      const parsed = parseApiKey(token);
      if (!parsed) return null;
      // A key scoped to an archived client stops with it.
      const [row] = await db
        .select({
          workspaceId: apiKeys.workspaceId,
          keyId: apiKeys.keyId,
          clientId: apiKeys.clientId,
          targetVisibility: apiKeys.targetVisibility,
          secretHash: apiKeys.secretHash,
          lastUsedAt: apiKeys.lastUsedAt,
        })
        .from(apiKeys)
        .leftJoin(
          clients,
          and(eq(clients.workspaceId, apiKeys.workspaceId), eq(clients.id, apiKeys.clientId)),
        )
        .where(
          and(
            eq(apiKeys.keyId, parsed.keyId),
            isNull(apiKeys.revokedAt),
            isNull(clients.archivedAt),
          ),
        );
      if (!row || !secretMatches(parsed.secret, row.secretHash)) return null;
      if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
        // Bookkeeping: a failed write must never turn a valid key away.
        await db
          .update(apiKeys)
          .set({ lastUsedAt: new Date() })
          .where(eq(apiKeys.keyId, row.keyId))
          .catch(() => undefined);
      }
      return {
        workspaceId: row.workspaceId,
        keyId: row.keyId,
        clientId: row.clientId,
        targetVisibility: row.targetVisibility,
      };
    },
    async dueSyncs(opts) {
      if (opts.providers.length === 0) return [];
      const providers = sql.join(
        opts.providers.map((p) => sql`${p}`),
        sql`, `,
      );
      const result = await db.execute<{ workspace_id: string; connection_id: string }>(sql`
        with candidates as (
          select c.workspace_id, c.id as connection_id, s.last_ok
          from connections c
          left join lateral (
            select
              min(coalesce(st.last_success_at, '-infinity')) as last_ok,
              max(st.updated_at) as last_try,
              coalesce(max(st.consecutive_failures), 0) as failures,
              bool_and(coalesce(st.not_before > now(), false)) as all_waiting
            from sync_state st
            where st.workspace_id = c.workspace_id and st.connection_id = c.id
          ) s on true
          where c.enabled
            and c.provider in (${providers})
            -- A login that can serve it now (ADR 0010): alive, and its link not backing off. With
            -- none, the connection waits for a person (every login needs reconnecting, or it has
            -- none) or for a link's backoff to end.
            and exists (
              select 1 from connection_logins cl
              join logins l on l.workspace_id = cl.workspace_id and l.id = cl.login_id
              where cl.workspace_id = c.workspace_id and cl.connection_id = c.id
                and l.status = 'ok'
                and (cl.not_before is null or cl.not_before <= now())
            )
            and not coalesce(s.all_waiting, false)
            -- Already queued, retrying or running: give the turn to the next connection.
            and not exists (
              select 1 from ${sql.identifier(JOBS_SCHEMA)}.job j
              where j.name = ${jobs.syncConnection.name}
                and j.singleton_key = c.id::text
                and j.state in ('created', 'retry', 'active')
            )
            and (s.last_ok is null or s.last_ok < now() - make_interval(mins => ${opts.everyMinutes}))
            and (
              s.last_try is null
              or s.failures = 0
              or s.last_try < now() - make_interval(
                mins => least(${opts.everyMinutes}, power(2, least(s.failures, 20)))::int
              )
            )
        ),
        ranked as (
          select *, row_number() over (
            partition by workspace_id order by last_ok nulls first, connection_id
          ) as turn
          from candidates
        )
        select workspace_id, connection_id from ranked
        where turn <= ${opts.perWorkspace}
        order by turn, last_ok nulls first, workspace_id
        limit ${opts.limit}
      `);
      return result.rows.map((r) => ({
        workspaceId: r.workspace_id,
        connectionId: r.connection_id,
      }));
    },
    async fxRatesThrough(source) {
      const [row] = await db
        .select({ through: sql<string | null>`${max(fxRates.date)}::text` })
        .from(fxRates)
        .where(eq(fxRates.source, source));
      return row?.through ?? null;
    },
    async saveFxRates(rows) {
      if (rows.length === 0) return 0;
      await db.transaction(async (tx) => {
        for (let i = 0; i < rows.length; i += FX_BATCH) {
          await tx
            .insert(fxRates)
            .values(rows.slice(i, i + FX_BATCH))
            .onConflictDoUpdate({
              target: [fxRates.date, fxRates.base, fxRates.quote],
              set: { rate: sql`excluded.rate`, source: sql`excluded.source` },
            });
        }
      });
      return rows.length;
    },
    async sweepQueryLogs(before) {
      // In batches, each its own short statement, so a busy install's day of rows never holds
      // one long transaction; a run cut short resumes where it stopped.
      let total = 0;
      for (;;) {
        const old = db
          .select({ ctid: sql`ctid` })
          .from(queryLogs)
          .where(lt(queryLogs.createdAt, before))
          .limit(SWEEP_BATCH);
        const done = await db.delete(queryLogs).where(sql`ctid in (${old})`);
        total += done.rowCount ?? 0;
        if ((done.rowCount ?? 0) < SWEEP_BATCH) return total;
      }
    },
    close: () => pool.end(),
  };
}
