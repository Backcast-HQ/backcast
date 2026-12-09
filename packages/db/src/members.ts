// What a signed-in person can open: their workspaces, and the clients inside one. RLS keeps
// workspaces apart, but `withWorkspace` trusts the id it's given; these helpers are how the app
// checks the person is a member before it reads a workspace's data.
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { clients, memberships, workspaces, type MembershipRole } from "./schema/tenancy.ts";
import { postgresError, type ScopedTx, type TenantDatabase } from "./tenant.ts";

export interface MemberWorkspace {
  id: string;
  name: string;
  slug: string;
  role: MembershipRole;
}

export interface ClientSummary {
  id: string;
  name: string;
  reportingCurrency: string;
  reportingTimeZone: string;
}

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
        .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId)),
    );
    if (ws) found.push({ ...ws, role });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
}

/**
 * Runs `fn` inside the workspace, as `withWorkspace` does, after checking in the same transaction
 * that the user is a member. Throws NotAMemberError otherwise, before `fn` runs.
 */
export async function withMember<T>(
  tenant: TenantDatabase,
  userId: string,
  workspaceId: string,
  fn: (tx: ScopedTx, role: MembershipRole) => Promise<T>,
): Promise<T> {
  return tenant.withWorkspace(workspaceId, async (tx) => {
    const [membership] = await tx
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
    if (!membership) throw new NotAMemberError();
    // app.user_id stays unset: with it, own_memberships would also show the user's rows in their
    // other workspaces, and fn must see this workspace only.
    return fn(tx, membership.role);
  });
}

/** The workspace's clients that aren't archived, by name. Run inside withMember. */
export async function listClients(tx: ScopedTx): Promise<ClientSummary[]> {
  return tx
    .select({
      id: clients.id,
      name: clients.name,
      reportingCurrency: clients.reportingCurrency,
      reportingTimeZone: clients.reportingTimeZone,
    })
    .from(clients)
    .where(isNull(clients.archivedAt))
    .orderBy(asc(clients.name), asc(clients.id));
}

/** One client of the workspace, or null if it has none by that id (or it's archived). */
export async function getClient(tx: ScopedTx, clientId: string): Promise<ClientSummary | null> {
  const [row] = await tx
    .select({
      id: clients.id,
      name: clients.name,
      reportingCurrency: clients.reportingCurrency,
      reportingTimeZone: clients.reportingTimeZone,
    })
    .from(clients)
    .where(and(eq(clients.id, clientId), isNull(clients.archivedAt)));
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
 * Adds a user to a workspace, or leaves their role alone if they're already in it. Run inside
 * withWorkspace for that workspace. The caller decides who may join: RLS only scopes the row.
 */
export async function addMember(
  tx: ScopedTx,
  workspaceId: string,
  userId: string,
  role: MembershipRole,
): Promise<void> {
  await tx.insert(memberships).values({ workspaceId, userId, role }).onConflictDoNothing();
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
  return { id, name: input.name, slug: input.slug, role: "owner" };
}

export interface NewClient {
  name: string;
  /** An IANA time zone name. The workspace sets it; connectors never do. */
  reportingTimeZone: string;
  /** An ISO 4217 code, upper case. */
  reportingCurrency: string;
}

/**
 * Adds a client to the workspace. Run inside withMember for that workspace; the caller decides
 * which roles may add one. RLS refuses a workspaceId other than the transaction's own.
 */
export async function createClient(
  tx: ScopedTx,
  workspaceId: string,
  input: NewClient,
): Promise<ClientSummary> {
  const [row] = await tx
    .insert(clients)
    .values({ workspaceId, id: randomUUID(), ...input })
    .returning({
      id: clients.id,
      name: clients.name,
      reportingCurrency: clients.reportingCurrency,
      reportingTimeZone: clients.reportingTimeZone,
    });
  if (!row) throw new Error("the client was not saved");
  return row;
}
