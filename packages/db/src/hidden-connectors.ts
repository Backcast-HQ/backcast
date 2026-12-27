// Which connectors a workspace has hidden from its "Add a connection" screens (migration 0081),
// through the RLS-scoped transaction. Run each inside withWorkspace or withMember. Hiding is about
// adding only: nothing here touches a connection.
import { and, asc, count, eq, isNull } from "drizzle-orm";
import { connections } from "./schema/connections.ts";
import { hiddenConnectors } from "./schema/hidden-connectors.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

/** The providers the workspace has hidden, by id. None: every connector shows. */
export async function listHiddenConnectors(tx: ScopedTx): Promise<string[]> {
  const rows = await tx
    .select({ provider: hiddenConnectors.provider })
    .from(hiddenConnectors)
    .orderBy(asc(hiddenConnectors.provider));
  return rows.map((r) => r.provider);
}

/**
 * Shows or hides one connector for the workspace. `by` is the member doing it, recorded on a hide.
 * Hiding one already hidden, or showing one already shown, changes nothing.
 */
export async function setConnectorHidden(
  tx: ScopedTx,
  workspaceId: string,
  provider: string,
  hidden: boolean,
  by: string,
): Promise<void> {
  const mine = and(
    eq(hiddenConnectors.workspaceId, workspaceId),
    eq(hiddenConnectors.provider, provider),
  );
  const changed = hidden
    ? await tx
        .insert(hiddenConnectors)
        .values({ workspaceId, provider, hiddenBy: by })
        .onConflictDoNothing({ target: [hiddenConnectors.workspaceId, hiddenConnectors.provider] })
        .returning({ provider: hiddenConnectors.provider })
    : await tx
        .delete(hiddenConnectors)
        .where(mine)
        .returning({ provider: hiddenConnectors.provider });
  const targets = changed.map((c) => ({ type: "platform", id: c.provider, label: null }));
  const what = hidden ? "connector_hidden" : "connector_shown";
  await recordAudit(tx, "settings.changed", targets, what);
}

/**
 * How many connections the workspace has of each provider, across its brands, removed ones left
 * out: what hiding a connector leaves in place. Providers with none are absent.
 */
export async function connectionCountsByProvider(tx: ScopedTx): Promise<Record<string, number>> {
  const rows = await tx
    .select({ provider: connections.provider, n: count() })
    .from(connections)
    .where(isNull(connections.removedAt))
    .groupBy(connections.provider);
  return Object.fromEntries(rows.map((r) => [r.provider, r.n]));
}
