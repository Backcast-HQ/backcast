// After a connection syncs, its new campaigns and flows become efforts (ADR 0011). Runs inside the
// sync job, which is a singleton per connection while the job holds it: the caller stops once the
// job's signal is aborted, so discovery never runs past the job's expiry.
import { brands, connections, type Connection } from "@backcast/db";
import { discoverEfforts, type DiscoveryOptions, type DiscoveryResult } from "@backcast/goals";
import { and, eq } from "drizzle-orm";

export async function discoverAfterSync(
  db: Connection,
  req: { workspaceId: string; connectionId: string },
  options: DiscoveryOptions,
): Promise<DiscoveryResult | { skipped: string }> {
  return db.tenant.withWorkspace(req.workspaceId, async (tx) => {
    const [connection] = await tx
      .select({
        brandId: connections.brandId,
        provider: connections.provider,
        inReports: connections.inReports,
        removedAt: connections.removedAt,
      })
      .from(connections)
      .innerJoin(
        brands,
        and(eq(brands.workspaceId, connections.workspaceId), eq(brands.id, connections.brandId)),
      )
      .where(
        and(eq(connections.workspaceId, req.workspaceId), eq(connections.id, req.connectionId)),
      )
      // Held until this commits, so a removal (which locks the row for update) either waits for
      // this discovery or is seen by it: never an effort made for a connection just removed.
      .for("key share", { of: connections });
    if (!connection) return { skipped: "no such connection in this workspace" };
    if (connection.removedAt) return { skipped: "connection was removed" };
    // A connection left out of reports adds nothing a report reads, so it makes no efforts.
    if (!connection.inReports) return { skipped: "connection is not in reports" };
    return discoverEfforts(
      tx,
      {
        workspaceId: req.workspaceId,
        brandId: connection.brandId,
        id: req.connectionId,
        provider: connection.provider,
      },
      options,
    );
  });
}
