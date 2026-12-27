// A workspace's own platform apps (migration 0022), through the RLS-scoped transaction. Run each
// inside withWorkspace. Listing never reads the secret; only openPlatformApp does, for the server
// to sign in with the app or check a webhook it signed.
import { and, asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { platformApps, type PlatformAppKind } from "./schema/platform-apps.ts";
import type { Vault } from "./secrets/vault.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

// The vault binds each ciphertext to this, so a secret only opens for its own app.
const context = (id: string) => `platform_app:${id}:secret`;

export interface PlatformApp {
  id: string;
  kind: PlatformAppKind;
  label: string;
  /** The OAuth client ID (Meta's app ID). */
  clientId: string;
  createdAt: Date;
}

export interface NewPlatformApp {
  kind: PlatformAppKind;
  label: string;
  clientId: string;
  secret: string;
  /** A member of the workspace. */
  createdBy: string;
}

const columns = {
  id: platformApps.id,
  kind: platformApps.kind,
  label: platformApps.label,
  clientId: platformApps.clientId,
  createdAt: platformApps.createdAt,
};

/** Adds an app. The same client ID twice for one platform in a workspace is refused, not duplicated. */
export async function addPlatformApp(
  tx: ScopedTx,
  vault: Vault,
  workspaceId: string,
  app: NewPlatformApp,
): Promise<{ ok: true; id: string } | { ok: false; reason: "duplicate" }> {
  const id = randomUUID();
  const sealed = await vault.encrypt(tx, app.secret, context(id));
  const rows = await tx
    .insert(platformApps)
    .values({
      workspaceId,
      id,
      kind: app.kind,
      label: app.label,
      clientId: app.clientId,
      sealed,
      createdBy: app.createdBy,
    })
    .onConflictDoNothing({
      target: [platformApps.workspaceId, platformApps.kind, platformApps.clientId],
    })
    .returning({ id: platformApps.id });
  if (rows.length === 0) return { ok: false, reason: "duplicate" };
  const target = { type: "platform_app", id, label: app.label };
  await recordAudit(tx, "platform_app.added", target);
  return { ok: true, id };
}

/** The workspace's apps, oldest first, optionally of one kind. Never their secrets. */
export async function listPlatformApps(
  tx: ScopedTx,
  kind?: PlatformAppKind,
): Promise<PlatformApp[]> {
  return tx
    .select(columns)
    .from(platformApps)
    .where(kind ? eq(platformApps.kind, kind) : undefined)
    .orderBy(asc(platformApps.createdAt), asc(platformApps.id));
}

/** One app with its secret opened, or null when the workspace has no such app of that kind. */
export async function openPlatformApp(
  tx: ScopedTx,
  vault: Vault,
  id: string,
  kind: PlatformAppKind,
): Promise<(PlatformApp & { secret: string }) | null> {
  const [row] = await tx
    .select({ ...columns, sealed: platformApps.sealed })
    .from(platformApps)
    .where(and(eq(platformApps.id, id), eq(platformApps.kind, kind)));
  if (!row) return null;
  const { sealed, ...app } = row;
  const secret = (await vault.decrypt(tx, sealed, context(id))).reveal();
  return { ...app, secret };
}

/**
 * The secret of the workspace's app of this kind with this client ID, or null when it has none.
 * For refreshing a login granted to the app, which records only the client ID.
 */
export async function platformAppSecret(
  tx: ScopedTx,
  vault: Vault,
  kind: PlatformAppKind,
  clientId: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: platformApps.id })
    .from(platformApps)
    .where(and(eq(platformApps.kind, kind), eq(platformApps.clientId, clientId)));
  return row ? ((await openPlatformApp(tx, vault, row.id, kind))?.secret ?? null) : null;
}

/**
 * Renames an app, and replaces its secret when one is given (after the platform rotated it). The
 * client ID stays: a different one is a different app, and Shopify's privacy erase finds the
 * logins an app granted by it. Returns whether the workspace has the app.
 */
export async function updatePlatformApp(
  tx: ScopedTx,
  vault: Vault,
  id: string,
  change: { label: string; secret?: string | undefined },
): Promise<boolean> {
  const sealed =
    change.secret === undefined ? undefined : await vault.encrypt(tx, change.secret, context(id));
  const rows = await tx
    .update(platformApps)
    .set({ label: change.label, ...(sealed === undefined ? {} : { sealed }) })
    .where(eq(platformApps.id, id))
    .returning({ id: platformApps.id, label: platformApps.label });
  const targets = rows.map((r) => ({ type: "platform_app", ...r }));
  await recordAudit(tx, "platform_app.changed", targets, sealed === undefined ? "label" : "secret");
  return rows.length > 0;
}

/**
 * Removes an app. Logins made through it keep working where each holds its own copy of what it
 * needs to refresh (Google, Meta, TikTok). A Shopify login with an expiring token refreshes with
 * the app's secret, read from here, so it needs signing in again within the hour. Returns whether
 * an app was removed.
 */
export async function removePlatformApp(tx: ScopedTx, id: string): Promise<boolean> {
  const rows = await tx
    .delete(platformApps)
    .where(eq(platformApps.id, id))
    .returning({ id: platformApps.id, label: platformApps.label });
  const targets = rows.map((r) => ({ type: "platform_app", ...r }));
  await recordAudit(tx, "platform_app.removed", targets);
  return rows.length > 0;
}
