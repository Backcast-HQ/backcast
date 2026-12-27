// Which ad platform conversion actions a brand counts as its purchases (ADR 0016). Run inside
// withMember or withWorkspace: RLS keeps both to one workspace, and the caller decides which roles
// may change them.
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { connections } from "./schema/connections.ts";
import { brandPurchaseActions } from "./schema/purchase-actions.ts";
import { brands } from "./schema/tenancy.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

/** The providers whose conversion actions can count as purchases. */
export const PURCHASE_ACTION_PROVIDERS = [
  "google-ads",
  "meta-ads",
  "tiktok-ads",
  "linkedin-ads",
  "choozle",
  "microsoft-ads",
  "amazon-ads",
  "pinterest-ads",
  "snapchat-ads",
  "reddit-ads",
  "criteo",
  "adroll",
] as const;
/** More than any brand needs; it keeps one save bounded. */
export const MAX_PURCHASE_ACTIONS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PurchaseAction {
  connectionId: string;
  actionId: string;
}

/** The brand's chosen purchase actions, by connection then action. None: it hasn't chosen. */
export async function getPurchaseActions(tx: ScopedTx, brandId: string): Promise<PurchaseAction[]> {
  return tx
    .select({
      connectionId: brandPurchaseActions.connectionId,
      actionId: brandPurchaseActions.actionId,
    })
    .from(brandPurchaseActions)
    .where(eq(brandPurchaseActions.brandId, brandId))
    .orderBy(asc(brandPurchaseActions.connectionId), asc(brandPurchaseActions.actionId));
}

/** `invalid`: an action on a connection that isn't one of the brand's ad accounts, or no id. */
export type SetPurchaseActionsResult = "saved" | "missing" | "invalid" | "too_many";

/**
 * Replaces the brand's purchase actions with `next`, once each: a list, or a function of what's
 * saved, called under a lock on the brand (null from it is "invalid"). An empty list goes back to the
 * default rule. Every action must be on one of the brand's own ad platform connections.
 * "missing" when the brand is gone or archived.
 */
export async function setPurchaseActions(
  tx: ScopedTx,
  brandId: string,
  next: readonly PurchaseAction[] | ((saved: PurchaseAction[]) => readonly PurchaseAction[] | null),
): Promise<SetPurchaseActionsResult> {
  const [brand] = await tx
    .select({ workspaceId: brands.workspaceId, name: brands.name })
    .from(brands)
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)))
    .for("update");
  if (!brand) return "missing";
  // Read under the brand's lock, so a choice built on what's saved can't undo a save that won.
  const actions = typeof next === "function" ? next(await getPurchaseActions(tx, brandId)) : next;
  if (actions === null) return "invalid";
  const unique = new Map(actions.map((a) => [`${a.connectionId}\u0000${a.actionId}`, a]));
  if (unique.size > MAX_PURCHASE_ACTIONS) return "too_many";
  const ids = [...new Set(actions.map((a) => a.connectionId))];
  if (ids.some((id) => !UUID.test(id))) return "invalid";
  if ([...unique.values()].some((a) => a.actionId.length < 1 || a.actionId.length > 300)) {
    return "invalid";
  }
  if (ids.length > 0) {
    const own = await tx
      .select({ id: connections.id })
      .from(connections)
      .where(
        and(
          inArray(connections.id, ids),
          eq(connections.brandId, brandId),
          inArray(connections.provider, [...PURCHASE_ACTION_PROVIDERS]),
        ),
      );
    if (own.length !== ids.length) return "invalid";
  }
  await tx.delete(brandPurchaseActions).where(eq(brandPurchaseActions.brandId, brandId));
  if (unique.size > 0) {
    await tx.insert(brandPurchaseActions).values(
      [...unique.values()].map((a) => ({
        workspaceId: brand.workspaceId,
        brandId,
        connectionId: a.connectionId,
        actionId: a.actionId,
      })),
    );
  }
  const target = { type: "brand", id: brandId, label: brand.name };
  await recordAudit(tx, "brand.changed", target, "purchases");
  return "saved";
}
