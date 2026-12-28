// Named tasks that must see every workspace, run as backcast_system, which each table's system_all
// policy lets see every row (ADR 0001). Each is a method here, never a general query, so what
// crosses the tenant boundary is easy to review.
import type { TargetVisibility } from "./schema/goals.ts";
import { and, eq, gte, inArray, isNotNull, isNull, lt, max, min, ne, or, sql } from "drizzle-orm";
import { connections } from "./schema/connections.ts";
import { drizzle } from "drizzle-orm/node-postgres";
import { AI_DRAFT_KEEP_DAYS, type Logger } from "@backcast/core";
import { aiDrafts } from "./schema/ai.ts";
import { guardedPool } from "./pool.ts";
import { parseApiKey, secretMatches } from "./api-keys.ts";
import { auditStore, auditTx, recordAudit, type AuditContext, type AuditStore } from "./audit.ts";
import { operateAsStore, type OperateAsStore } from "./operate-as.ts";
import { pluginMailStore, type PluginMailStore } from "./plugin-mail.ts";
import { rateLimitStore, type RateLimitStore } from "./rate-limits.ts";
import { releaseStore, type ReleaseStore } from "./releases.ts";
import { unsubscribeStore, type UnsubscribeStore } from "./unsubscribe.ts";
import { workspaceDeletionStore, type WorkspaceDeletionStore } from "./workspace-deletion.ts";
import { ssoProviderStore, type SsoProviderStore } from "./sso-providers.ts";
import { workspaceSessionStore, type WorkspaceSessionStore } from "./workspace-sessions.ts";
import { jobs, JOBS_SCHEMA } from "./jobs.ts";
import { apiKeys } from "./schema/api-keys.ts";
import { connectionAlerts } from "./schema/connection-alerts.ts";
import { invitationBrands, invitations, type InvitationRole } from "./schema/invitations.ts";
import { queryLogs } from "./schema/query-logs.ts";
import { syncRuns } from "./schema/sync-runs.ts";
import { rawLiveIdListings, rawLiveIds } from "./schema/raw.ts";
import { shareLinks } from "./schema/share-links.ts";
import { shopifyRedactions } from "./schema/shopify-redactions.ts";
import { parseShareToken, type ShareView } from "./share-links.ts";
import { brands, membershipBrands, memberships, users, workspaces } from "./schema/tenancy.ts";
import { hashInvitationToken, retryDeadlock } from "./team.ts";
import { fxRates } from "./schema/wh.ts";
import { workspaceKeys } from "./schema/keys.ts";
import {
  dropExpiredPartition,
  expiredPartitions,
  type ExpiredPartition,
  type RetentionCutoffs,
} from "./retention.ts";

export interface DueSync {
  workspaceId: string;
  /** The workspace's address, for asking a host about it. */
  workspaceSlug: string;
  connectionId: string;
}

export interface DueSyncOptions {
  /** Providers the worker has a connector for; others are never due. */
  providers: readonly string[];
  /** A connection is due when its oldest stream last succeeded longer ago than this. */
  everyMinutes: number;
  /** At most this many connections per workspace per pass, so one agency can't crowd out others. */
  perWorkspace: number;
  /** Workspaces with a number of their own, by id, in place of `perWorkspace`. */
  workspaceTurns?: Readonly<Record<string, number>>;
  limit: number;
  /** Workspaces to leave out, such as those a host made read only. Their turns go to others. */
  skipWorkspaces?: readonly string[];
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
  /** Null: every brand in the workspace. */
  brandId: string | null;
  /** Which targets its queries may return (ADR 0011). */
  targetVisibility: TargetVisibility;
  /** Whether its workspace has MCP on (migration 0082): /mcp turns every key away while it's off. */
  mcpEnabled: boolean;
  /** Its workspace's address, for links to the app in what it's answered. */
  workspaceSlug: string;
  /**
   * The member it drafts for (ADR 0037), when it may draft: set when the key was made with Can
   * draft and the member who made it is still in the workspace. Null otherwise.
   */
  draftsFor: string | null;
}

/** What an invitation link leads to, for the page that opens it. */
export interface InvitationView {
  /** For asking a host about the workspace, never shown. */
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  email: string;
  role: InvitationRole;
  /** Whether it gives every brand; the page never names the ones it gives otherwise. */
  allBrands: boolean;
  state: "open" | "expired" | "accepted" | "revoked";
}

/** What an open share link may show: one view of one brand in one workspace (ADR 0020). */
export interface SharedLinkScope {
  workspaceId: string;
  /** For asking a host about the workspace, never shown. */
  workspaceSlug: string;
  linkId: string;
  brandId: string;
  view: ShareView;
}

export type AcceptOutcome =
  | { ok: true; workspaceSlug: string }
  | { ok: false; reason: "invalid" | "expired" | "accepted" | "revoked" | "wrong_email" };

/** last_used_at is written at most this often per key, so busy keys don't write on every call. */
const LAST_USED_EVERY_MS = 60_000;

export interface SystemDatabase {
  /**
   * The workspace and brand scope of a presented API key, or null when it isn't a key, isn't
   * known, is revoked, or its secret doesn't match. Never says which.
   */
  authenticateApiKey(token: string): Promise<ApiKeyIdentity | null>;
  /**
   * The workspace, brand and view an open share link shows, or null when the token isn't a link,
   * isn't known, its secret doesn't match, or it's revoked, expired or for an archived brand.
   * Never says which.
   */
  shareLinkByToken(token: string, now?: Date): Promise<SharedLinkScope | null>;
  /** The workspace of a share link this plugin made (ADR 0059), or null for any other link. */
  pluginShareLinkWorkspace(plugin: string, linkId: string): Promise<string | null>;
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
  /**
   * The invitation a link's token belongs to, in any workspace, or null if none does. Says only
   * what the invitation page shows: whose workspace, for which address, and whether it still works.
   */
  invitationByToken(token: string, now?: Date): Promise<InvitationView | null>;
  /** The account with this address, for the audit log, or null. Never tell anyone which. */
  userIdByEmail(email: string): Promise<string | null>;
  /**
   * How many invitations were emailed since `since` in every workspace: by everyone, and by
   * `userId`.
   */
  invitationsSince(since: Date, userId: string): Promise<{ all: number; byUser: number }>;
  /**
   * Accepts an open invitation for the signed-in user, whose email must be the one invited: adds
   * them to the workspace with its role and brands (or leaves their membership alone if they're in
   * it already) and marks it accepted, in one transaction. A brand deleted since isn't given; with
   * none left, they join with no brands, never with every one (ADR 0060).
   * `audit` logs their joining, in the workspace it's for.
   */
  acceptInvitation(
    token: string,
    user: { id: string; email: string },
    now?: Date,
    audit?: AuditContext | null,
  ): Promise<AcceptOutcome>;
  /** Deletes query log rows made before this time, in every workspace. Returns how many. */
  sweepQueryLogs(before: Date): Promise<number>;
  /**
   * Deletes sync runs that ended before this time, and runs that never finished and started before
   * it, in every workspace. Returns how many.
   */
  sweepSyncRuns(before: Date): Promise<number>;
  /**
   * Live-id listings (ADR 0041), in every workspace: deletes unfinished ones that started over
   * LIVE_ID_UNFINISHED_HOURS before `now` (a dead worker's), and the staged ids of held ones over
   * LIVE_ID_HOLD_DAYS old, whose row stays as the record of its hold or release until the stream's
   * next listing replaces it. Returns how many listings and how many held listings' ids went.
   */
  sweepLiveIdListings(now: Date): Promise<{ unfinished: number; expired: number }>;
  /**
   * Marks open AI drafts past their time expired, and deletes expired and discarded ones resolved
   * more than AI_DRAFT_KEEP_DAYS before `now`, in every workspace (ADR 0037). Accepted drafts stay.
   * Returns how many were expired and how many deleted.
   */
  sweepAiDrafts(now: Date): Promise<{ expired: number; deleted: number }>;
  /**
   * Every workspace's id, for the rare task that must look in each one, such as a Shopify store
   * asking for its data to be erased. The task itself runs inside each workspace, under RLS.
   */
  workspaceIds(): Promise<string[]>;
  /**
   * Shopify shop/redact requests not yet carried out, received between `from` and `to`, oldest
   * first: the sweep sends each one's job again, in case a send was lost.
   */
  pendingShopRedactions(
    from: Date,
    to: Date,
  ): Promise<{ workspaceId: string; id: string; receivedAt: Date }[]>;
  /**
   * Connections removed before `before` and not yet purged, oldest first: the sweep sends each
   * one's purge again, in case a send was lost or its retries ran out.
   */
  pendingConnectionPurges(
    before: Date,
  ): Promise<{ workspaceId: string; connectionId: string; removedAt: Date }[]>;
  /**
   * Connections with connection alert work left, in every workspace: ones whose every login needs
   * signing in again and no episode is open (no sync will find them), then ones with an open
   * episode (to close when it heals, or to email if its "down" email was lost) or a recovered one
   * whose "recovered" email hasn't gone, longest unchecked first. The sweep checks each in its
   * workspace.
   */
  pendingConnectionAlerts(limit: number): Promise<{ workspaceId: string; connectionId: string }[]>;
  /**
   * How many workspace data keys each master key other than `currentId` still wraps, so a start
   * can say `backcast rewrap-keys` hasn't run since a rotation (ADR 0006). Ids only, no key material.
   */
  dataKeysOffMasterKey(currentId: string): Promise<{ masterKeyId: string; count: number }[]>;
  /** Monthly warehouse partitions entirely before their schema's cutoff (ADR 0025). */
  expiredPartitions(cutoffs: RetentionCutoffs): Promise<ExpiredPartition[]>;
  /**
   * Detaches and drops one partition past `cutoff` through drop_expired_partition, which checks
   * it again and refuses anything else.
   */
  dropExpiredPartition(partition: string, cutoff: string): ReturnType<typeof dropExpiredPartition>;
  /** Attempt counts for the sign-in limits, shared by every web process (rate-limits.ts). */
  rateLimits: RateLimitStore;
  /** What the daily update check found, for the whole install (releases.ts). */
  releases: ReleaseStore;
  /** Sessions as a member (ADR 0030): opened, checked, ended and swept across workspaces. */
  operateAs: OperateAsStore;
  /** Workspaces' identity providers (ADR 0064). */
  sso: SsoProviderStore;
  /** Sessions held to one workspace on one host (ADR 0063). */
  workspaceSessions: WorkspaceSessionStore;
  /** Pruning a workspace's audit log (ADR 0061). */
  audit: AuditStore;
  /** Email plugins send through the core (CR-22): limits, records and listing. */
  pluginMail: PluginMailStore;
  /** Unsubscribe links in email a plugin sent outside a workspace (ADR 0059). */
  unsubscribe: UnsubscribeStore;
  /** Scheduled deletions and their purge, across workspaces (ADR 0039). */
  workspaceDeletions: WorkspaceDeletionStore;
  close(): Promise<void>;
}

/** Compared against when no link is found: the hash of no secret anyone can present. */
const NO_HASH = "0".repeat(64);

/** Rows per insert: five parameters each, well under Postgres's 65535 parameter limit. */
const FX_BATCH = 2000;
/** Query log rows deleted per statement. */
const SWEEP_BATCH = 10_000;
/** A live-id listing unfinished this long was left by a dead worker (ADR 0041). */
export const LIVE_ID_UNFINISHED_HOURS = 24;
/** A held live-id pass can be released, and keeps its staged ids, this long (ADR 0041). */
export const LIVE_ID_HOLD_DAYS = 7;

export function systemDatabase(
  url: string,
  options: { max?: number; log?: Logger; connectionTimeoutMillis?: number } = {},
): SystemDatabase {
  const pool = guardedPool(
    {
      connectionString: url,
      max: options.max ?? 2,
      // Unset, a query waits for a free connection for as long as it takes.
      ...(options.connectionTimeoutMillis
        ? { connectionTimeoutMillis: options.connectionTimeoutMillis }
        : {}),
    },
    "system",
    options.log,
  );
  const db = drizzle(pool);
  return {
    async authenticateApiKey(token) {
      const parsed = parseApiKey(token);
      if (!parsed) return null;
      // A key scoped to an archived brand stops with it.
      const [row] = await db
        .select({
          workspaceId: apiKeys.workspaceId,
          keyId: apiKeys.keyId,
          brandId: apiKeys.brandId,
          targetVisibility: apiKeys.targetVisibility,
          secretHash: apiKeys.secretHash,
          lastUsedAt: apiKeys.lastUsedAt,
          mcpEnabled: workspaces.mcpEnabled,
          workspaceSlug: workspaces.slug,
          canDraft: apiKeys.canDraft,
          // Set null when the member leaves (migration 0012), after removeMember revoked the key.
          createdBy: apiKeys.createdBy,
        })
        .from(apiKeys)
        .innerJoin(workspaces, eq(workspaces.id, apiKeys.workspaceId))
        .leftJoin(
          brands,
          and(eq(brands.workspaceId, apiKeys.workspaceId), eq(brands.id, apiKeys.brandId)),
        )
        .where(
          and(
            eq(apiKeys.keyId, parsed.keyId),
            isNull(apiKeys.revokedAt),
            isNull(brands.archivedAt),
            // A workspace scheduled for deletion answers no key (ADR 0039).
            isNull(workspaces.deleteAfter),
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
        brandId: row.brandId,
        targetVisibility: row.targetVisibility,
        mcpEnabled: row.mcpEnabled,
        workspaceSlug: row.workspaceSlug,
        draftsFor: row.canDraft ? row.createdBy : null,
      };
    },
    async shareLinkByToken(token, now = new Date()) {
      const parsed = parseShareToken(token);
      if (!parsed) return null;
      const [row] = await db
        .select({
          workspaceId: shareLinks.workspaceId,
          workspaceSlug: workspaces.slug,
          linkId: shareLinks.linkId,
          brandId: shareLinks.brandId,
          viewKind: shareLinks.viewKind,
          viewId: shareLinks.viewId,
          controls: shareLinks.controls,
          secretHash: shareLinks.secretHash,
          expiresAt: shareLinks.expiresAt,
          revokedAt: shareLinks.revokedAt,
          archivedAt: brands.archivedAt,
          deleteAfter: workspaces.deleteAfter,
        })
        .from(shareLinks)
        .innerJoin(
          brands,
          and(eq(brands.workspaceId, shareLinks.workspaceId), eq(brands.id, shareLinks.brandId)),
        )
        .innerJoin(workspaces, eq(workspaces.id, shareLinks.workspaceId))
        .where(eq(shareLinks.linkId, parsed.linkId));
      // The secret is compared even for an unknown link, so the time taken says nothing either.
      const matches = secretMatches(parsed.secret, row?.secretHash ?? NO_HASH);
      if (!row || !matches) return null;
      // A workspace scheduled for deletion shows nothing (ADR 0039).
      if (row.revokedAt || row.archivedAt || row.deleteAfter) return null;
      if (row.expiresAt && row.expiresAt <= now) return null;
      return {
        workspaceId: row.workspaceId,
        workspaceSlug: row.workspaceSlug,
        linkId: row.linkId,
        brandId: row.brandId,
        view: { kind: row.viewKind, id: row.viewId, controls: row.controls },
      };
    },
    async pluginShareLinkWorkspace(plugin, linkId) {
      const [row] = await db
        .select({ workspaceId: shareLinks.workspaceId })
        .from(shareLinks)
        .where(and(eq(shareLinks.linkId, linkId), eq(shareLinks.plugin, plugin)));
      return row?.workspaceId ?? null;
    },
    async invitationsSince(since, userId) {
      const [row] = await db
        .select({
          all: sql<number>`count(*)::int`,
          byUser: sql<number>`(count(*) filter (where ${invitations.emailedBy} = ${userId}))::int`,
        })
        .from(invitations)
        .where(gte(invitations.emailedAt, since));
      return { all: row?.all ?? 0, byUser: row?.byUser ?? 0 };
    },
    async userIdByEmail(email) {
      const [row] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email.trim().toLowerCase()));
      return row?.id ?? null;
    },
    async invitationByToken(token, now = new Date()) {
      const [row] = await db
        .select({
          workspaceId: workspaces.id,
          workspaceName: workspaces.name,
          workspaceSlug: workspaces.slug,
          email: invitations.email,
          role: invitations.role,
          allBrands: invitations.allBrands,
          expiresAt: invitations.expiresAt,
          acceptedAt: invitations.acceptedAt,
          revokedAt: invitations.revokedAt,
          deleteAfter: workspaces.deleteAfter,
        })
        .from(invitations)
        .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
        .where(eq(invitations.tokenHash, hashInvitationToken(token)));
      if (!row) return null;
      const state = row.acceptedAt
        ? "accepted"
        : row.revokedAt || row.deleteAfter
          ? "revoked"
          : row.expiresAt <= now
            ? "expired"
            : "open";
      return {
        workspaceId: row.workspaceId,
        workspaceName: row.workspaceName,
        workspaceSlug: row.workspaceSlug,
        email: row.email,
        role: row.role,
        allBrands: row.allBrands,
        state,
      };
    },
    async acceptInvitation(token, user, now = new Date(), audit = null) {
      const tokenHash = hashInvitationToken(token);
      const columns = {
        workspaceId: invitations.workspaceId,
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
        allBrands: invitations.allBrands,
        expiresAt: invitations.expiresAt,
        acceptedAt: invitations.acceptedAt,
        revokedAt: invitations.revokedAt,
      };
      type Found = typeof invitations.$inferSelect;
      /** Why it can't be accepted, or null. */
      const refusal = (
        row: Pick<Found, keyof typeof columns> | undefined,
        workspace: { deleteAfter: Date | null } | undefined,
      ) => {
        if (!row || !workspace) return "invalid" as const;
        if (row.acceptedAt) return "accepted" as const;
        // A workspace scheduled for deletion takes no one new (ADR 0039).
        if (row.revokedAt || workspace.deleteAfter) return "revoked" as const;
        if (row.expiresAt <= now) return "expired" as const;
        if (row.email !== user.email.trim().toLowerCase()) return "wrong_email" as const;
        return null;
      };
      // Before any lock: someone with a link that isn't theirs, or isn't open, never holds a row
      // that a change to the workspace's people is waiting for.
      const [asked] = await db
        .select({ ...columns, deleteAfter: workspaces.deleteAfter })
        .from(invitations)
        .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
        .where(eq(invitations.tokenHash, tokenHash));
      const early = refusal(asked, asked);
      if (early || !asked) return { ok: false, reason: early ?? "invalid" } as const;
      const accept = () =>
        db.transaction(async (tx) => {
          // The one order everything that changes a workspace's people locks in (team.ts): the
          // workspace, the person's membership, the invitation. The workspace so a purge or a
          // deletion can't start between this check and the join: both take a lock this one stops,
          // while a new row naming the workspace, which is all most changes need, goes on.
          const [workspace] = await tx
            .select({ slug: workspaces.slug, deleteAfter: workspaces.deleteAfter })
            .from(workspaces)
            .where(eq(workspaces.id, asked.workspaceId))
            .for("no key update");
          await tx
            .select({ userId: memberships.userId })
            .from(memberships)
            .where(
              and(eq(memberships.workspaceId, asked.workspaceId), eq(memberships.userId, user.id)),
            )
            .for("update");
          // Locked, so the same link accepted twice at once joins once.
          const [row] = await tx
            .select(columns)
            .from(invitations)
            .where(eq(invitations.tokenHash, tokenHash))
            .for("update");
          const reason = refusal(row, workspace);
          if (reason || !row || !workspace) {
            return { ok: false, reason: reason ?? "invalid" } as const;
          }
          const { workspaceId, role, allBrands } = row;
          const [joined] = await tx
            .insert(memberships)
            .values({ workspaceId, userId: user.id, role, allBrands })
            .onConflictDoNothing()
            .returning({ id: memberships.userId });
          if (joined && !allBrands) {
            const scope = await tx
              .select({ brandId: invitationBrands.brandId })
              .from(invitationBrands)
              .where(eq(invitationBrands.invitationId, row.id));
            if (scope.length > 0) {
              await tx
                .insert(membershipBrands)
                .values(scope.map(({ brandId }) => ({ workspaceId, userId: user.id, brandId })));
            }
          }
          if (joined && audit && audit.workspaceId === workspaceId) {
            auditTx(tx, audit);
            const target = { type: "member", id: joined.id, label: row.email };
            await recordAudit(tx, "member.joined", target);
          }
          await tx
            .update(invitations)
            .set({ acceptedAt: now, acceptedBy: user.id })
            .where(and(eq(invitations.workspaceId, row.workspaceId), eq(invitations.id, row.id)));
          return { ok: true, workspaceSlug: workspace.slug } as const;
        });
      return retryDeadlock(accept);
    },
    async dueSyncs(opts) {
      if (opts.providers.length === 0) return [];
      const providers = sql.join(
        opts.providers.map((p) => sql`${p}`),
        sql`, `,
      );
      const skip = opts.skipWorkspaces ?? [];
      const skipped =
        skip.length === 0
          ? sql``
          : sql`and c.workspace_id not in (${sql.join(
              skip.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`;
      const result = await db.execute<{
        workspace_id: string;
        slug: string;
        connection_id: string;
      }>(sql`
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
            -- A workspace scheduled for deletion is locked: nothing syncs (ADR 0039).
            and not exists (
              select 1 from workspaces wd
              where wd.id = c.workspace_id and wd.delete_after is not null
            )
            ${skipped}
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
        select r.workspace_id, w.slug, r.connection_id from ranked r
        join workspaces w on w.id = r.workspace_id
        where r.turn <= coalesce(
          (${JSON.stringify(opts.workspaceTurns ?? {})}::jsonb ->> r.workspace_id::text)::int,
          ${opts.perWorkspace}::int
        )
        order by r.turn, r.last_ok nulls first, r.workspace_id
        limit ${opts.limit}
      `);
      return result.rows.map((r) => ({
        workspaceId: r.workspace_id,
        workspaceSlug: r.slug,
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
    async pendingShopRedactions(from, to) {
      return db
        .select({
          workspaceId: shopifyRedactions.workspaceId,
          id: shopifyRedactions.id,
          receivedAt: shopifyRedactions.receivedAt,
        })
        .from(shopifyRedactions)
        .where(
          and(
            isNull(shopifyRedactions.doneAt),
            gte(shopifyRedactions.receivedAt, from),
            lt(shopifyRedactions.receivedAt, to),
          ),
        )
        .orderBy(shopifyRedactions.receivedAt)
        .limit(5000);
    },
    async pendingConnectionPurges(before) {
      const rows = await db
        .select({
          workspaceId: connections.workspaceId,
          connectionId: connections.id,
          removedAt: connections.removedAt,
        })
        .from(connections)
        .where(lt(connections.removedAt, before))
        .orderBy(connections.removedAt)
        .limit(5000);
      return rows.flatMap((r) => (r.removedAt ? [{ ...r, removedAt: r.removedAt }] : []));
    },
    async pendingConnectionAlerts(limit) {
      // Connections whose every login needs signing in again, with no open episode: no sync runs
      // to find them (the dispatcher skips them), as when a login another connection shares dies.
      const unwatched = await db.execute<{ workspace_id: string; connection_id: string }>(sql`
        select c.workspace_id, c.id as connection_id
        from connections c
        where c.enabled
          and exists (
            select 1 from connection_logins cl
            where cl.workspace_id = c.workspace_id and cl.connection_id = c.id)
          and not exists (
            select 1 from connection_logins cl
            join logins l on l.workspace_id = cl.workspace_id and l.id = cl.login_id
            where cl.workspace_id = c.workspace_id and cl.connection_id = c.id
              and l.status = 'ok')
          and not exists (
            select 1 from connection_alerts a
            where a.workspace_id = c.workspace_id and a.connection_id = c.id
              and a.closed_at is null)
        order by c.workspace_id, c.id
        limit ${limit}`);
      const found = unwatched.rows.map((r) => ({
        workspaceId: r.workspace_id,
        connectionId: r.connection_id,
      }));
      // Then episodes with work left, the longest unchecked first, so connections down for months
      // never crowd out newer ones.
      const rows = await db
        .select({
          workspaceId: connectionAlerts.workspaceId,
          connectionId: connectionAlerts.connectionId,
        })
        .from(connectionAlerts)
        .where(
          or(
            isNull(connectionAlerts.closedAt),
            and(
              eq(connectionAlerts.closedAs, "recovered"),
              isNotNull(connectionAlerts.downSentAt),
              isNull(connectionAlerts.recoveredSentAt),
            ),
          ),
        )
        .groupBy(connectionAlerts.workspaceId, connectionAlerts.connectionId)
        .orderBy(min(connectionAlerts.checkedAt))
        .limit(Math.max(0, limit - found.length));
      return [...found, ...rows];
    },
    async workspaceIds() {
      const rows = await db.select({ id: workspaces.id }).from(workspaces);
      return rows.map((r) => r.id);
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
    async sweepAiDrafts(now) {
      const expired = await db
        .update(aiDrafts)
        .set({ status: "expired", resolvedAt: now })
        .where(and(eq(aiDrafts.status, "open"), lt(aiDrafts.expiresAt, now)));
      const deleted = await db
        .delete(aiDrafts)
        .where(
          and(
            inArray(aiDrafts.status, ["expired", "discarded"]),
            lt(aiDrafts.resolvedAt, new Date(now.getTime() - AI_DRAFT_KEEP_DAYS * 86_400_000)),
          ),
        );
      return { expired: expired.rowCount ?? 0, deleted: deleted.rowCount ?? 0 };
    },
    async sweepLiveIdListings(now) {
      const unfinished = await db
        .delete(rawLiveIdListings)
        .where(
          and(
            isNull(rawLiveIdListings.heldReason),
            lt(
              rawLiveIdListings.startedAt,
              new Date(now.getTime() - LIVE_ID_UNFINISHED_HOURS * 3_600_000),
            ),
          ),
        );
      const stale = db
        .select({ id: rawLiveIdListings.id })
        .from(rawLiveIdListings)
        .where(
          and(
            isNotNull(rawLiveIdListings.heldReason),
            lt(
              rawLiveIdListings.startedAt,
              new Date(now.getTime() - LIVE_ID_HOLD_DAYS * 86_400_000),
            ),
          ),
        );
      const expired = await db
        .selectDistinct({ id: rawLiveIds.listingId })
        .from(rawLiveIds)
        .where(inArray(rawLiveIds.listingId, stale));
      if (expired.length > 0) {
        await db.delete(rawLiveIds).where(
          inArray(
            rawLiveIds.listingId,
            expired.map((e) => e.id),
          ),
        );
      }
      return { unfinished: unfinished.rowCount ?? 0, expired: expired.length };
    },
    async sweepSyncRuns(before) {
      let total = 0;
      for (;;) {
        const old = db
          .select({ id: syncRuns.id })
          .from(syncRuns)
          .where(
            or(
              lt(syncRuns.finishedAt, before),
              and(isNull(syncRuns.finishedAt), lt(syncRuns.startedAt, before)),
            ),
          )
          .limit(SWEEP_BATCH);
        const done = await db.delete(syncRuns).where(inArray(syncRuns.id, old));
        total += done.rowCount ?? 0;
        if ((done.rowCount ?? 0) < SWEEP_BATCH) return total;
      }
    },
    async dataKeysOffMasterKey(currentId) {
      const rows = await db
        .select({ masterKeyId: workspaceKeys.masterKeyId, count: sql<number>`count(*)::int` })
        .from(workspaceKeys)
        .where(ne(workspaceKeys.masterKeyId, currentId))
        .groupBy(workspaceKeys.masterKeyId)
        .orderBy(workspaceKeys.masterKeyId);
      return rows;
    },
    expiredPartitions: (cutoffs) => expiredPartitions(pool, cutoffs),
    dropExpiredPartition: (partition, cutoff) => dropExpiredPartition(pool, partition, cutoff),
    rateLimits: rateLimitStore(db),
    releases: releaseStore(db),
    operateAs: operateAsStore(db),
    sso: ssoProviderStore(db),
    workspaceSessions: workspaceSessionStore(db),
    audit: auditStore(db),
    pluginMail: pluginMailStore(db),
    unsubscribe: unsubscribeStore(db),
    workspaceDeletions: workspaceDeletionStore(db),
    close: () => pool.end(),
  };
}
