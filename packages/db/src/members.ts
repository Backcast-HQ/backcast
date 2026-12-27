// What a signed-in person can open: their workspaces, and the brands inside one. RLS keeps
// workspaces apart, but `withWorkspace` trusts the id it's given; these helpers are how the app
// checks the person is a member before it reads a workspace's data.
import { randomUUID } from "node:crypto";
import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import {
  brands,
  memberships,
  workspaces,
  type BusinessType,
  type LeadCallRule,
  type LeadFormRule,
  type MembershipRole,
} from "./schema/tenancy.ts";
import { noteActive } from "./activity.ts";
import { auditing, recordAudit, type AuditContext, type AuditVariant } from "./audit.ts";
import { postgresError, type ScopedTx, type TenantDatabase } from "./tenant.ts";

export interface MemberWorkspace {
  id: string;
  name: string;
  slug: string;
  role: MembershipRole;
  /** When its scheduled deletion may start (ADR 0039); null when none is scheduled. */
  deleteAfter: Date | null;
}

export interface BrandSummary {
  id: string;
  name: string;
  reportingCurrency: string;
  reportingTimeZone: string;
  businessType: BusinessType;
  /** The seed of its theme, or null for Contour's own colors (ADR 0029). */
  accentColor: string | null;
  /** The color behind its logo, or null for white. */
  logoBackground: string | null;
  /** Its logo's SHA-256, which the logo's URL carries, or null when it has none. */
  logo: string | null;
}

/** The columns a BrandSummary reads. */
const BRAND_SUMMARY = {
  id: brands.id,
  name: brands.name,
  reportingCurrency: brands.reportingCurrency,
  reportingTimeZone: brands.reportingTimeZone,
  businessType: brands.businessType,
  accentColor: brands.accentColor,
  logoBackground: brands.logoBackground,
  // Written out in full: Drizzle drops table names from a one-table select's columns, which would
  // leave the inner query comparing brand_logos with itself. The outer table is always "brands".
  logo: sql<
    string | null
  >`(select bl.sha256 from brand_logos bl where bl.workspace_id = "brands"."workspace_id" and bl.brand_id = "brands"."id")`,
};

/** Thrown when someone opens a workspace they don't belong to. Treat it as not found. */
export class NotAMemberError extends Error {
  constructor() {
    super("not a member of this workspace");
    this.name = "NotAMemberError";
  }
}

/** The workspaces a user belongs to, by name. */
export async function workspacesForUser(
  tenant: TenantDatabase,
  userId: string,
): Promise<MemberWorkspace[]> {
  // Memberships are readable by their user before a workspace is chosen (own_memberships);
  // each workspace's own row is readable only inside it.
  const rows = await tenant.withUser(userId, (tx) =>
    tx
      .select({ workspaceId: memberships.workspaceId, role: memberships.role })
      .from(memberships)
      .where(eq(memberships.userId, userId)),
  );
  const found: MemberWorkspace[] = [];
  for (const { workspaceId, role } of rows) {
    const [ws] = await tenant.withWorkspace(workspaceId, (tx) =>
      tx
        .select({
          id: workspaces.id,
          name: workspaces.name,
          slug: workspaces.slug,
          deleteAfter: workspaces.deleteAfter,
        })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId)),
    );
    if (ws) found.push({ ...ws, role });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
}

export interface WithMemberOptions {
  /** The member's own request, which counts as them being active. */
  active?: boolean;
  /**
   * Keeps their role and brands as read until the transaction ends. For making something that
   * outlives the request (an API key, a share link, an invitation): a change to their access then
   * waits, and revokes what was made if it's now more than they have (team.ts, setMemberAccess).
   */
  hold?: boolean;
  /** Logs the changes `fn` makes, as withWorkspace's does (ADR 0061). */
  audit?: AuditContext | null | undefined;
  /**
   * Lets a client in (ADR 0060); without it they're refused, as if they weren't a member, so
   * nothing opens to them by oversight. "read": in a read-only transaction, where Postgres refuses
   * any change. "write": only for leaving the workspace.
   */
  clients?: "read" | "write";
}

/**
 * Runs `fn` inside the workspace as the member: after checking in the same transaction that they
 * are one, and held to the brands their membership gives (ADR 0060), which RLS enforces on every
 * table a brand owns. Throws NotAMemberError otherwise, and for a client unless `clients` lets
 * them in, before `fn` runs. Everything the app reads or changes for a signed-in person goes through
 * here, never `withWorkspace`, which reads the whole workspace.
 *
 * With `active`, notes the member as active (activity.ts): pass it only for a request the member
 * makes themselves, signed in through their own session. Anyone acting as them (support staff in an
 * operate-as session) leaves it off, so their visits never count as the member's.
 */
export async function withMember<T>(
  tenant: TenantDatabase,
  userId: string,
  workspaceId: string,
  fn: (tx: ScopedTx, role: MembershipRole) => Promise<T>,
  options: WithMemberOptions = {},
): Promise<T> {
  return tenant.withMembership(
    workspaceId,
    userId,
    async (tx, member) => {
      if (!member) throw new NotAMemberError();
      if (member.role === "client") {
        if (!options.clients) throw new NotAMemberError();
        // Postgres won't turn this back off once the transaction has read anything, which it has.
        if (options.clients === "read") await tx.execute(sql`set transaction read only`);
      }
      // Every signed-in page load, action and API call passes here: their last active time,
      // written at most hourly in the background, never holding up or failing this request.
      if (options.active) noteActive(tenant, workspaceId, userId);
      // app.user_id stays unset: with it, own_memberships would also show the user's rows in their
      // other workspaces, and fn must see this workspace only.
      return fn(tx, member.role);
    },
    { hold: options.hold === true, audit: options.audit },
  );
}

/**
 * Whether the transaction reads every brand (ADR 0060): a member with all of them, or a process
 * acting for the workspace. For what the app must leave out itself, since row level security lets it
 * through: a shared lookup's entries name other brands' campaigns.
 */
export async function seesEveryBrand(tx: ScopedTx): Promise<boolean> {
  const { rows } = await tx.execute<{ all: boolean }>(sql`select app_all_brands() as all`);
  return rows[0]?.all === true;
}

/** The workspace's brands that aren't archived, by name. Run inside withMember. */
export async function listBrands(tx: ScopedTx): Promise<BrandSummary[]> {
  return tx
    .select(BRAND_SUMMARY)
    .from(brands)
    .where(isNull(brands.archivedAt))
    .orderBy(asc(brands.name), asc(brands.id));
}

/** One brand of the workspace, or null if it has none by that id (or it's archived). */
export async function getBrand(tx: ScopedTx, brandId: string): Promise<BrandSummary | null> {
  const [row] = await tx
    .select(BRAND_SUMMARY)
    .from(brands)
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)));
  return row ?? null;
}

/** Whether a workspace with this id exists. Says nothing else about it. */
export async function workspaceExists(
  tenant: TenantDatabase,
  workspaceId: string,
): Promise<boolean> {
  const rows = await tenant.withWorkspace(workspaceId, (tx) =>
    tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)),
  );
  return rows.length > 0;
}

/**
 * Adds a user to a workspace with every brand, or leaves them as they are if they're already in it. Run inside
 * withWorkspace for that workspace. The caller decides who may join: RLS only scopes the row.
 */
export async function addMember(
  tx: ScopedTx,
  workspaceId: string,
  userId: string,
  role: MembershipRole,
): Promise<void> {
  const added = await tx
    .insert(memberships)
    .values({ workspaceId, userId, role })
    .onConflictDoNothing()
    .returning({ id: memberships.userId });
  // They're the one acting (joining the demo), so the event's actor names them.
  const targets = added.map((m) => ({ type: "member", id: m.id, label: null }));
  await recordAudit(tx, "member.joined", targets);
}

/** Thrown by createWorkspace when another workspace already has the slug. */
export class SlugTakenError extends Error {
  constructor() {
    super("a workspace already has this slug");
    this.name = "SlugTakenError";
  }
}

export interface NewWorkspace {
  name: string;
  /** Lowercase letters, digits and inner hyphens, up to 63 (the column's check). */
  slug: string;
}

/**
 * Creates a workspace and makes the user its owner, in one transaction: there is never a workspace
 * without an owner. The caller decides who may create one. Throws SlugTakenError if the slug is in
 * use (by any workspace: slugs are unique across the install).
 */
export async function createWorkspace(
  tenant: TenantDatabase,
  userId: string,
  input: NewWorkspace,
): Promise<MemberWorkspace> {
  const id = randomUUID();
  try {
    await tenant.withWorkspace(id, async (tx) => {
      await tx.insert(workspaces).values({ id, name: input.name, slug: input.slug });
      await tx.insert(memberships).values({ workspaceId: id, userId, role: "owner" });
    });
  } catch (error) {
    const pg = postgresError(error);
    if (pg?.code === "23505" && pg.message.includes("workspaces_slug_key")) {
      throw new SlugTakenError();
    }
    throw error;
  }
  return { id, name: input.name, slug: input.slug, role: "owner", deleteAfter: null };
}

export interface NewBrand {
  name: string;
  /** An IANA time zone name. The workspace sets it; connectors never do. */
  reportingTimeZone: string;
  /** An ISO 4217 code, upper case. */
  reportingCurrency: string;
  /** Default: an online store. */
  businessType?: BusinessType;
}

/**
 * Adds a brand to the workspace. Run inside withMember for that workspace; the caller decides
 * which roles may add one. RLS refuses a workspaceId other than the transaction's own.
 */
export async function createBrand(
  tx: ScopedTx,
  workspaceId: string,
  input: NewBrand,
): Promise<BrandSummary> {
  const [row] = await tx
    .insert(brands)
    .values({ workspaceId, id: randomUUID(), ...input })
    .returning(BRAND_SUMMARY);
  if (!row) throw new Error("the brand was not saved");
  await recordAudit(tx, "brand.added", { type: "brand", id: row.id, label: row.name });
  return row;
}

/**
 * Locks the workspace's row until the transaction ends, then counts its active (not archived)
 * brands. Run inside withMember, before adding a brand when a limit applies: a second add in the
 * same workspace waits here until the first commits or rolls back, so two adds at once can't both
 * pass a limit. Other writes in the workspace don't wait (the lock is `FOR NO KEY UPDATE`).
 */
export async function lockActiveBrandCount(tx: ScopedTx, workspaceId: string): Promise<number> {
  const locked = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .for("no key update");
  if (locked.length === 0) throw new Error("the workspace was not found");
  const [row] = await tx
    .select({ n: count() })
    .from(brands)
    .where(and(eq(brands.workspaceId, workspaceId), isNull(brands.archivedAt)));
  return row?.n ?? 0;
}

export interface BrandChanges {
  name?: string;
  businessType?: BusinessType;
  /** Six-digit lowercase hex, or null for Contour's own colors. The caller checks the format. */
  accentColor?: string | null;
  logoBackground?: string | null;
}

/**
 * Changes a brand's name, business type or theme. Run inside withMember; the caller decides which roles
 * may. Null when the workspace has no such brand, or it's archived.
 */
export async function updateBrand(
  tx: ScopedTx,
  brandId: string,
  changes: BrandChanges,
): Promise<BrandSummary | null> {
  if (Object.values(changes).every((v) => v === undefined)) return getBrand(tx, brandId);
  // What changed, for the audit log: a form saved as it was changes nothing.
  const [before] = auditing(tx)
    ? await tx.select(BRAND_SUMMARY).from(brands).where(eq(brands.id, brandId)).for("update")
    : [];
  const [row] = await tx
    .update(brands)
    .set(changes)
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)))
    .returning(BRAND_SUMMARY);
  if (row && before) {
    for (const [field, what] of BRAND_CHANGES) {
      if (row[field] === before[field]) continue;
      await recordAudit(tx, "brand.changed", { type: "brand", id: row.id, label: row.name }, what);
    }
  }
  return row ?? null;
}

/** What the audit log calls each change updateBrand makes. */
const BRAND_CHANGES: [keyof BrandChanges, AuditVariant<"brand.changed">][] = [
  ["name", "name"],
  ["businessType", "business_type"],
  ["accentColor", "theme"],
  ["logoBackground", "logo"],
];

/** Logs that what counts as a brand's leads was set, for the setters that return it. */
async function recordLeads(tx: ScopedTx, rows: { id: string; label: string }[]): Promise<void> {
  const targets = rows.map((r) => ({ type: "brand", ...r }));
  await recordAudit(tx, "brand.changed", targets, "leads");
}

/** The GA4 key event names that count as a brand's leads, or null if it's gone or archived. */
export async function getLeadEvents(tx: ScopedTx, brandId: string): Promise<string[] | null> {
  const [row] = await tx
    .select({ leadEvents: brands.leadEvents })
    .from(brands)
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)));
  return row ? row.leadEvents : null;
}

/**
 * Sets which GA4 key events count as a brand's leads, sorted and without repeats. Run inside
 * withMember; the caller decides which roles may. False when the brand is gone or archived.
 */
export async function setLeadEvents(
  tx: ScopedTx,
  brandId: string,
  events: readonly string[],
): Promise<boolean> {
  const leadEvents = [...new Set(events)].sort();
  const rows = await tx
    .update(brands)
    .set({ leadEvents })
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)))
    .returning({ id: brands.id, label: brands.name });
  await recordLeads(tx, rows);
  return rows.length > 0;
}

/** The CallRail calls and form submissions that count as a brand's leads (ADR 0049). */
export interface CallRailLeads {
  calls: LeadCallRule;
  forms: LeadFormRule;
}

/** Which CallRail outcomes count as a brand's leads, or null if it's gone or archived. */
export async function getCallRailLeads(
  tx: ScopedTx,
  brandId: string,
): Promise<CallRailLeads | null> {
  const [row] = await tx
    .select({ calls: brands.leadCallRule, forms: brands.leadForms })
    .from(brands)
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)));
  return row ?? null;
}

/**
 * Sets which CallRail calls and form submissions count as a brand's leads, `leads@callrail`
 * (ADR 0049). Run inside withMember; the caller decides which roles may. False when the brand is
 * gone or archived.
 */
export async function setCallRailLeads(
  tx: ScopedTx,
  brandId: string,
  choice: CallRailLeads,
): Promise<boolean> {
  const rows = await tx
    .update(brands)
    .set({ leadCallRule: choice.calls, leadForms: choice.forms })
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)))
    .returning({ id: brands.id, label: brands.name });
  await recordLeads(tx, rows);
  return rows.length > 0;
}
