// The audit log (ADR 0061, migration 0119): who changed what in a workspace, for the workspaces a
// host keeps one for (HostServices.auditLog). Each event is written by recordAudit in the
// transaction that makes the change, so a change that fails leaves none.
//
// Who is acting, and whether the log is on at all, is fixed when the transaction is opened
// (withWorkspace's `audit`). In a transaction opened without it, recordAudit does nothing.
//
// To log a new kind of change: add its action and sentence to EVENTS, and call recordAudit in the
// function that makes the change.
import { and, desc, eq, gte, lt, or, sql, type SQL } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { isIP } from "node:net";
import { auditEvents } from "./schema/audit-events.ts";
import type { InvitationRole } from "./schema/invitations.ts";
import type { MembershipRole } from "./schema/tenancy.ts";
import type { ScopedTx, TenantDatabase } from "./tenant.ts";

const INVITED: Record<InvitationRole | "member_scoped" | "resent", string> = {
  admin: "Invited someone to join as an admin.",
  member: "Invited someone to join as a member.",
  member_scoped: "Invited someone to join as a member who sees only some brands.",
  client: "Invited someone to join as a client.",
  resent: "Sent an invitation again.",
};
const ROLE_CHANGED: Record<MembershipRole, string> = {
  owner: "Made someone an owner.",
  admin: "Made someone an admin.",
  member: "Made someone a member.",
  client: "Made someone a client.",
};

/**
 * Every action, with the sentence shown for it: one, or one per variant. Written here and nowhere
 * else, so a summary is always the core's own words and never holds data. Names are kept for good:
 * never rename one or use it for something else. `<thing>.<verb>`, lowercase.
 */
const EVENTS = {
  "member.invited": INVITED,
  "member.invitation_revoked": {
    revoked: "Revoked an invitation.",
    member_removed: "Revoked an invitation, because the person who sent it left the workspace.",
    role_changed: "Revoked an invitation, because the person who sent it may no longer invite.",
    invitee_changed:
      "Revoked an invitation, because the person it was for was removed or given other access.",
    account_claimed:
      "Revoked an invitation, because the owner of its sender's email address took the account over.",
  },
  "member.joined": "Joined the workspace.",
  "member.role_changed": ROLE_CHANGED,
  "member.scope_changed": "Changed which brands a member can see.",
  "member.removed": {
    removed: "Removed someone from the workspace.",
    left: "Left the workspace.",
  },
  "connection.added": "Connected an account.",
  "connection.reconnected": {
    account: "Connected an account again.",
    login: "Signed in to a platform again, for every connection that uses the login.",
  },
  "connection.changed": {
    loading_on: "Turned a connection's data loading on.",
    loading_off: "Turned a connection's data loading off.",
    reports_on: "Turned a connection's data on in reports.",
    reports_off: "Turned a connection's data off in reports.",
    settings: "Changed a connection's settings.",
  },
  "connection.removed": {
    removed: "Removed a connection and the data it loaded.",
    shop_erased: "Removed a store's connection, because Shopify asked for its data to be erased.",
  },
  "login.added": "Added a login to a platform.",
  "login.removed": {
    removed: "Removed a login to a platform.",
    with_connection: "Removed a login to a platform with the only connection that used it.",
    shop_erased: "Removed a store's login, because Shopify asked for its data to be erased.",
  },
  "platform_app.added": "Added a platform app.",
  "platform_app.changed": {
    label: "Saved a platform app's name.",
    secret: "Replaced a platform app's secret.",
  },
  "platform_app.removed": "Removed a platform app.",
  "report.published": "Published a report.",
  "report.deleted": "Deleted a report.",
  "share_link.created": "Made a share link.",
  "share_link.revoked": {
    revoked: "Revoked a share link.",
    member_removed: "Revoked a share link, because the person who made it left the workspace.",
    access_changed: "Revoked a share link, because the person who made it now sees less.",
    report_deleted: "Revoked a share link, because its report was deleted.",
    account_claimed:
      "Revoked a share link, because the owner of its maker's email address took the account over.",
  },
  "api_key.created": "Made an API key.",
  "api_key.revoked": {
    revoked: "Revoked an API key.",
    member_removed: "Revoked an API key, because the person who made it left the workspace.",
    access_changed: "Revoked an API key, because the person who made it now sees less.",
    account_claimed:
      "Revoked an API key, because the owner of its maker's email address took the account over.",
  },
  "brand.added": "Added a brand.",
  "brand.changed": {
    name: "Changed a brand's name.",
    business_type: "Changed a brand's business type.",
    theme: "Changed a brand's color.",
    logo: "Changed a brand's logo.",
    leads: "Set what counts as a brand's leads.",
    purchases: "Set what counts as a brand's purchases.",
    competitors: "Set a brand's search competitors.",
  },
  "brand.archived": "Archived a brand.",
  "settings.changed": {
    mcp_on: "Turned the MCP server on.",
    mcp_off: "Turned the MCP server off.",
    connector_shown: "Showed a platform on Add a connection.",
    connector_hidden: "Hid a platform from Add a connection.",
  },
  "ai_settings.changed": "Changed the AI provider settings.",
  "ai_settings.removed": "Removed the AI provider and its key.",
  "workspace.deletion_scheduled": "Scheduled the workspace to be deleted.",
  "workspace.deletion_canceled": "Canceled the workspace's deletion.",
  "auth.signed_in": "Signed in.",
  "auth.signed_out": "Signed out.",
  "auth.handed_off": "Signed in on the workspace's own domain.",
  "auth.password_changed": {
    added: "Added a password to their account.",
    changed: "Changed their password.",
    reset: "Set a new password with a link from their email.",
    operator: "Set a new password with a link from whoever runs the server.",
  },
  "auth.way_added": {
    google: "Added Google as a way to sign in.",
    microsoft: "Added Microsoft as a way to sign in.",
  },
  "auth.way_removed": {
    password: "Removed their password.",
    google: "Removed Google as a way to sign in.",
    microsoft: "Removed Microsoft as a way to sign in.",
  },
  "auth.account_claimed":
    "Showed that their email address is theirs, which ended every earlier way in to the account.",
  "auth.sso_signed_in": "Signed in through the workspace's identity provider.",
  "auth.sso_refused": {
    refused: "A sign-in through the workspace's identity provider was refused.",
    last: "A sign-in through the workspace's identity provider was refused. Later ones this hour aren't listed.",
  },
  "auth.sso_provider_added": "Added an identity provider for signing in.",
  "auth.sso_provider_changed": "Changed an identity provider for signing in.",
  "auth.sso_provider_removed":
    "Removed an identity provider, and signed out everyone who came through it.",
  "auth.sign_in_failed": {
    failed: "A sign-in to a member's account failed.",
    last: "A sign-in to a member's account failed. Later failures this hour aren't listed.",
  },
  "operate_as.started": {
    read: "Started a session as a member, to look only.",
    write: "Started a session as a member that can make changes.",
  },
  "operate_as.opened": "Opened a session as a member.",
  "operate_as.ended": {
    ended: "A session as a member ended.",
    expired: "A session as a member ran out of time.",
    link_unused: "A session as a member ended, because its link wasn't opened.",
    hook_failed: "A session as a member was stopped before it could be opened.",
  },
} as const satisfies Record<`${string}.${string}`, string | Readonly<Record<string, string>>>;

/** An action an event can name. */
export type AuditAction = keyof typeof EVENTS;
/** Every action, for a filter to group by the part before the dot. Only ever added to. */
export const AUDIT_ACTIONS: readonly AuditAction[] = Object.freeze(
  Object.keys(EVENTS) as AuditAction[],
);
/** Which of an action's sentences: undefined for an action with one. */
export type AuditVariant<A extends AuditAction> = (typeof EVENTS)[A] extends string
  ? undefined
  : Extract<keyof (typeof EVENTS)[A], string>;
type VariantArg<A extends AuditAction> =
  undefined extends AuditVariant<A> ? [variant?: undefined] : [variant: AuditVariant<A>];

/** Who made a change: names as they were at the time. */
export type AuditActor =
  /** All null: someone who didn't show who they are. Only the id: their account is deleted. */
  | { kind: "user"; userId: string | null; name: string | null; email: string | null }
  /** A host's staff viewing as a member (ADR 0030). */
  | {
      kind: "staff";
      staffEmail: string;
      userId: string;
      name: string | null;
      email: string | null;
    }
  | { kind: "api_key"; keyId: string; label: string }
  /** The worker, a plugin, or a platform's own request. */
  | { kind: "system" };

/** What an event is about. `label` is a name from the data: show it as text, never markup. */
export interface AuditTarget {
  type: string;
  id: string | null;
  label: string | null;
}

/** One event of a workspace's audit log. */
export interface AuditEvent {
  id: string;
  at: Date;
  actor: AuditActor;
  /** One of AUDIT_ACTIONS, or one a newer release added. */
  action: string;
  target: AuditTarget | null;
  /** One plain sentence in the core's own words, never from data. */
  summary: string;
  ip: string | null;
  userAgent: string | null;
}

/** An open transaction's log: the workspace's is on, and this is who is acting. */
export interface AuditContext {
  workspaceId: string;
  actor: AuditActor;
}

// One for the process, however many times this module is loaded: a bundler (Next's layers) can load
// it twice, and an event looked up in the wrong copy would be lost without a word.
const CONTEXTS = Symbol.for("backcast.audit.contexts");
const shared = globalThis as { [CONTEXTS]?: WeakMap<object, AuditContext> };
const contexts = (shared[CONTEXTS] ??= new WeakMap<object, AuditContext>());

/**
 * Turns the log on for a transaction. withWorkspace calls it, and the few tasks backcast_system
 * runs before a workspace is known.
 */
export function auditTx(tx: object, context: AuditContext): void {
  contexts.set(tx, context);
}

/** Whether changes in this transaction are logged, for a read only an event needs. */
export function auditing(tx: object): boolean {
  return contexts.has(tx);
}

/** From here on, changes in this transaction go under `actor`: a session as a member starting. */
export function auditAs(tx: object, actor: AuditActor): void {
  const context = contexts.get(tx);
  if (context) contexts.set(tx, { ...context, actor });
}

/** Whether the person acting is this user themselves (not staff viewing as them). */
export function auditActorIs(tx: object, userId: string): boolean {
  const actor = contexts.get(tx)?.actor;
  return actor?.kind === "user" && actor.userId === userId;
}

const NAME_MAX = 200;

/** Cut to `max` characters without splitting one that takes two code units. */
function clip(value: string | null, max: number): string | null {
  if (value === null || value.length <= max) return value;
  return value.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}

const ACTOR_COLUMNS = sql.raw(
  "actor_kind, actor_user_id, actor_name, actor_email, staff_email, api_key_id, api_key_label",
);

/** What an event stores of who acted, in the order of ACTOR_COLUMNS. */
function actorValues(actor: AuditActor): SQL {
  const person = actor.kind === "user" || actor.kind === "staff" ? actor : null;
  const staff = actor.kind === "staff" ? actor.staffEmail : null;
  const key = actor.kind === "api_key" ? actor : null;
  return sql`${actor.kind}, ${person?.userId ?? null}::uuid,
    ${clip(person?.name || null, NAME_MAX)}, ${clip(person?.email ?? null, 320)},
    ${clip(staff, 320)}, ${clip(key?.keyId ?? null, 64)}, ${clip(key?.label ?? null, NAME_MAX)}`;
}

/** The sentence for an action and variant. */
export function auditSummary<A extends AuditAction>(
  action: A,
  ...[variant]: VariantArg<A>
): string {
  const words: string | Readonly<Record<string, string>> = EVENTS[action];
  const summary = typeof words === "string" ? words : words[variant ?? ""];
  if (!summary) throw new Error(`the audit log has no sentence for ${action}`);
  return summary;
}

/**
 * Writes one event for a change, in the change's own transaction: call it in the function that
 * makes the change, after it. It does nothing unless the workspace's log is on (see the top of
 * this file). A list of targets writes an event for each. The sentence comes from the action and
 * its variant, so nothing typed or read can end up in it: a name goes in the target's `label`.
 */
export async function recordAudit<A extends AuditAction>(
  tx: Runner,
  action: A,
  target: AuditTarget | readonly AuditTarget[] | null,
  ...variant: VariantArg<A>
): Promise<void> {
  const context = contexts.get(tx);
  if (!context) return;
  const targets: readonly (AuditTarget | null)[] = Array.isArray(target)
    ? (target as readonly AuditTarget[])
    : [target as AuditTarget | null];
  await writeAudit(tx, context, action, auditSummary(action, ...variant), targets);
}

type Runner = Pick<ScopedTx, "execute">;

/** Where a sign-in, or the opening of a session as a member, came from. */
export interface AuditClient {
  ip: string | null;
  /** The browser's own words: data, however long or odd. */
  userAgent: string | null;
}

/** As stored: only a real address, and a browser cut to 512 printable characters. */
function clientValues(client: AuditClient | undefined): AuditClient {
  const ip = client?.ip && isIP(client.ip) !== 0 ? clip(client.ip, 64) : null;
  const agent = client?.userAgent?.replace(/\p{Cc}/gu, "").trim() || null;
  return { ip, userAgent: clip(agent, 512) };
}

/**
 * Writes one event for each target, as `context`'s actor. For recordAudit and the sign-ins, which
 * alone have a `client`; everything else goes through recordAudit.
 */
export async function writeAudit(
  tx: Runner,
  context: AuditContext,
  action: AuditAction,
  summary: string,
  targets: readonly (AuditTarget | null)[],
  client?: AuditClient,
): Promise<void> {
  const actor = actorValues(context.actor);
  const from = clientValues(client);
  // Only the columns the app may set: Drizzle's insert would name every one, id and time too.
  const rows = targets.map(
    (t) => sql`(${context.workspaceId}::uuid, ${actor}, ${action}, ${t?.type ?? null},
      ${clip(t?.id ?? null, NAME_MAX)}, ${clip(t?.label ?? null, NAME_MAX)}, ${summary},
      ${from.ip}, ${from.userAgent})`,
  );
  // Far under Postgres's limit on bind parameters, however many a removal revokes.
  for (let i = 0; i < rows.length; i += 500) {
    await tx.execute(sql`
      insert into audit_events (workspace_id, ${ACTOR_COLUMNS}, action, target_type, target_id,
        target_label, summary, ip, user_agent)
      values ${sql.join(rows.slice(i, i + 500), sql`, `)}`);
  }
}

/** The type of target an operate-as session's events name (ADR 0030). */
export const OPERATE_AS_TARGET = "operate_as_session";

/**
 * Records what became of sessions as a member (their opening, their end) in the transaction that
 * changes them, by copying who and what from each one's start. A session whose start isn't in a
 * log gets nothing, so there's no host to ask, whichever process or role gets here.
 */
export async function recordSessionAudit<A extends "operate_as.opened" | "operate_as.ended">(
  tx: Runner,
  sessionIds: readonly string[],
  action: A,
  client: AuditClient | undefined,
  ...variant: VariantArg<A>
): Promise<void> {
  if (sessionIds.length === 0) return;
  const from = clientValues(client);
  await tx.execute(sql`
    insert into audit_events (workspace_id, ${ACTOR_COLUMNS}, action, target_type, target_id,
      target_label, summary, ip, user_agent)
    select workspace_id, ${ACTOR_COLUMNS}, ${action}, target_type, target_id, target_label,
      ${auditSummary(action, ...variant)}, ${from.ip}, ${from.userAgent}
    from audit_events
    where target_type = ${OPERATE_AS_TARGET} and action = 'operate_as.started'
      and target_id in (${sql.join(
        sessionIds.map((id) => sql`${id}`),
        sql`, `,
      )})`);
}

/** What listAuditEvents reads. */
export interface AuditFilter {
  /** From this time on. */
  since?: Date;
  /** Before this time. */
  before?: Date;
  /** What this person did, and what a host's staff did viewing as them. */
  actorUserId?: string;
  /** Any of these actions. One ending in `.*` (`member.*`) is every action of that thing. */
  actions?: readonly string[];
  /** Events a page, 1 to 1000. Default 100. */
  limit?: number;
  /** The `cursor` of the page before, with the same filter. */
  cursor?: string;
}

export interface AuditPage {
  /** Newest first. */
  events: AuditEvent[];
  /** For the next page; null on the last. */
  cursor: string | null;
}

export const AUDIT_PAGE = 100;
export const AUDIT_PAGE_MAX = 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTION = /^[a-z_]{1,40}\.(?:[a-z_]{1,40}|\*)$/;
/** An event's exact time, to the microsecond (a Date keeps only milliseconds), and its id. */
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)_([0-9a-f-]{36})$/;

function validDate(value: Date, what: string): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new RangeError(`${what} must be a date`);
  }
  return value;
}

/**
 * One page of the audit log of the workspace `tx` is scoped to, newest first: run it inside
 * withWorkspace or withMember, after checking the person may read it. Row-level security keeps it
 * to that workspace. Pages carry on from the exact row the last one ended on, so events at the same
 * instant are never skipped or repeated. Throws RangeError for a filter it can't read.
 */
export async function listAuditEvents(tx: ScopedTx, filter: AuditFilter = {}): Promise<AuditPage> {
  const e = auditEvents;
  const limit = filter.limit ?? AUDIT_PAGE;
  if (!Number.isInteger(limit) || limit < 1 || limit > AUDIT_PAGE_MAX) {
    throw new RangeError(`limit must be a whole number from 1 to ${AUDIT_PAGE_MAX}`);
  }
  const where: (SQL | undefined)[] = [sql`${e.workspaceId} = app_workspace_id()`];
  if (filter.since !== undefined) where.push(gte(e.at, validDate(filter.since, "since")));
  if (filter.before !== undefined) where.push(lt(e.at, validDate(filter.before, "before")));
  if (filter.actorUserId !== undefined) {
    if (!UUID.test(filter.actorUserId)) throw new RangeError("actorUserId must be a UUID");
    where.push(eq(e.actorUserId, filter.actorUserId));
  }
  if (filter.actions !== undefined) {
    const any = filter.actions.map((action) => {
      if (!ACTION.test(action)) throw new RangeError("an action reads thing.verb or thing.*");
      return action.endsWith(".*")
        ? sql`starts_with(${e.action}, ${action.slice(0, -1)})`
        : eq(e.action, action);
    });
    where.push(any.length > 0 ? or(...any) : sql`false`);
  }
  if (filter.cursor !== undefined) {
    const [, at = "", id = ""] = CURSOR.exec(filter.cursor) ?? [];
    if (!UUID.test(id) || Number.isNaN(Date.parse(at))) {
      throw new RangeError("that isn't a cursor from this log");
    }
    where.push(sql`(${e.at}, ${e.id}) < (${at}::timestamptz, ${id}::uuid)`);
  }
  const rows = await tx
    .select({
      event: e,
      exact: sql<string>`to_char(${e.at} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    })
    .from(e)
    .where(and(...where))
    .orderBy(desc(e.at), desc(e.id))
    // One more than asked for says whether there's another page.
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = rows.length > limit ? page.at(-1) : undefined;
  return {
    events: page.map((r) => toEvent(r.event)),
    cursor: last ? `${last.exact}_${last.event.id}` : null,
  };
}

type Row = typeof auditEvents.$inferSelect;

function toActor(row: Row): AuditActor {
  const person = { name: row.actorName, email: row.actorEmail };
  const userId = row.actorUserId;
  switch (row.actorKind) {
    case "user":
      return { kind: "user", userId, ...person };
    case "staff":
      return { kind: "staff", staffEmail: row.staffEmail ?? "", userId: userId ?? "", ...person };
    case "api_key":
      return { kind: "api_key", keyId: row.apiKeyId ?? "", label: row.apiKeyLabel ?? "" };
    case "system":
      return { kind: "system" };
  }
}

function toEvent(row: Row): AuditEvent {
  return {
    id: row.id,
    at: row.at,
    actor: toActor(row),
    action: row.action,
    target: row.targetType
      ? { type: row.targetType, id: row.targetId, label: row.targetLabel }
      : null,
    summary: row.summary,
    ip: row.ip,
    userAgent: row.userAgent,
  };
}

/** The audit log as backcast_system reaches it (SystemDatabase.audit). */
export interface AuditStore {
  /** Deletes a workspace's events from before this time. Returns how many. */
  prune(workspaceId: string, before: Date): Promise<number>;
}

/** Events deleted per statement, so a long log never holds one long transaction. */
const PRUNE_BATCH = 10_000;

export function auditStore(db: NodePgDatabase): AuditStore {
  return {
    async prune(workspaceId, before) {
      if (!UUID.test(workspaceId)) throw new RangeError("workspaceId must be a UUID");
      validDate(before, "before");
      let total = 0;
      for (;;) {
        const old = db
          .select({ id: auditEvents.id })
          .from(auditEvents)
          .where(and(eq(auditEvents.workspaceId, workspaceId), lt(auditEvents.at, before)))
          .limit(PRUNE_BATCH);
        const done = await db.delete(auditEvents).where(sql`${auditEvents.id} in (${old})`);
        total += done.rowCount ?? 0;
        if ((done.rowCount ?? 0) < PRUNE_BATCH) return total;
      }
    },
  };
}

/** The audit log for a host's plugin (plugin-api's CoreServices.audit). */
export interface AuditServices {
  /**
   * A page of a workspace's log, newest first. The host decides who may see it: the core shows it
   * nowhere. Rejects with a RangeError for a filter it can't read.
   */
  list(workspaceId: string, filter?: AuditFilter): Promise<AuditPage>;
  /**
   * Deletes a workspace's events from before a time, for good, and resolves to how many. The core
   * never deletes them itself, except with the workspace. Rejects without DATABASE_SYSTEM_URL.
   */
  prune(workspaceId: string, before: Date): Promise<number>;
}

/** `system` is asked for on each call, so a missing DATABASE_SYSTEM_URL rejects only a prune. */
export function auditServices(
  tenant: () => Pick<TenantDatabase, "withWorkspace">,
  system: () => { audit: AuditStore } | undefined,
): AuditServices {
  return {
    list: async (workspaceId, filter = {}) =>
      tenant().withWorkspace(workspaceId, (tx) => listAuditEvents(tx, filter)),
    prune: async (workspaceId, before) => {
      const store = system()?.audit;
      if (!store) throw new Error("pruning the audit log needs DATABASE_SYSTEM_URL");
      return store.prune(workspaceId, before);
    },
  };
}
