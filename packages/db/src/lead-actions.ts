// Which Google Ads conversion actions a brand counts as its ad leads (ADR 0032), beside its
// purchase actions (ADR 0016). Run inside withMember or withWorkspace: RLS keeps both to one
// workspace, and the caller decides which roles may change them.
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { PurchaseAction } from "./purchase-actions.ts";
import { connections } from "./schema/connections.ts";
import { brandLeadActions } from "./schema/lead-actions.ts";
import { brands } from "./schema/tenancy.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

/**
 * The providers whose actions a brand chooses as leads. Meta's and LinkedIn's lead form actions
 * count by rule (ADR 0032); Google's per-action counts include secondary actions, so it's a choice.
 */
export const LEAD_ACTION_PROVIDERS = ["google-ads"] as const;
/** More than any brand needs; it keeps one save bounded. */
export const MAX_LEAD_ACTIONS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A chosen lead action: the connection that lands it and its id there. */
export type LeadAction = PurchaseAction;

/** The brand's chosen lead actions, by connection then action. None: Google adds no ad leads. */
export async function getLeadActions(tx: ScopedTx, brandId: string): Promise<LeadAction[]> {
  return tx
    .select({ connectionId: brandLeadActions.connectionId, actionId: brandLeadActions.actionId })
    .from(brandLeadActions)
    .where(eq(brandLeadActions.brandId, brandId))
    .orderBy(asc(brandLeadActions.connectionId), asc(brandLeadActions.actionId));
}

/** `invalid`: an action on a connection that isn't one of the brand's Google Ads accounts, or no id. */
export type SetLeadActionsResult = "saved" | "missing" | "invalid" | "too_many";

/**
 * Replaces the brand's lead actions with `next`, once each: a list, or a function of what's saved,
 * called under a lock on the brand (null from it is "invalid"). An empty list goes back to none.
 * Every action must be on one of the brand's own Google Ads connections. "missing" when the brand
 * is gone or archived.
 */
export async function setLeadActions(
  tx: ScopedTx,
  brandId: string,
  next: readonly LeadAction[] | ((saved: LeadAction[]) => readonly LeadAction[] | null),
): Promise<SetLeadActionsResult> {
  const [brand] = await tx
    .select({ workspaceId: brands.workspaceId, name: brands.name })
    .from(brands)
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)))
    .for("update");
  if (!brand) return "missing";
  // Read under the brand's lock, so a choice built on what's saved can't undo a save that won.
  const actions = typeof next === "function" ? next(await getLeadActions(tx, brandId)) : next;
  if (actions === null) return "invalid";
  const unique = new Map(actions.map((a) => [`${a.connectionId}\u0000${a.actionId}`, a]));
  if (unique.size > MAX_LEAD_ACTIONS) return "too_many";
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
          inArray(connections.provider, [...LEAD_ACTION_PROVIDERS]),
        ),
      );
    if (own.length !== ids.length) return "invalid";
  }
  await tx.delete(brandLeadActions).where(eq(brandLeadActions.brandId, brandId));
  if (unique.size > 0) {
    await tx.insert(brandLeadActions).values(
      [...unique.values()].map((a) => ({
        workspaceId: brand.workspaceId,
        brandId,
        connectionId: a.connectionId,
        actionId: a.actionId,
      })),
    );
  }
  const target = { type: "brand", id: brandId, label: brand.name };
  await recordAudit(tx, "brand.changed", target, "leads");
  return "saved";
}
