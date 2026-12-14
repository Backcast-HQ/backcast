// Ready-made blend offers (ADR 0042, Decision 5) as a brand is set up: each time it gains a source
// in reports (a connection saved, or put back in reports), it's offered the ready-made blends its
// sources now make. Offers only: nothing is a blend until a person accepts one on the Fields page.
// Behind BACKCAST_SOURCED_METRICS.
import { sourcedMetricsEnabled } from "@backcast/core";
import type { ScopedTx } from "@backcast/db";
import { offerReadyMadeBlends } from "@backcast/semantic";

/** Offers the brand the ready-made blends its sources make, in the caller's transaction. */
export async function offerSetupBlends(
  tx: ScopedTx,
  workspaceId: string,
  brandId: string,
): Promise<void> {
  if (!sourcedMetricsEnabled()) return;
  await offerReadyMadeBlends(tx, { workspaceId, brandId, origin: "setup" });
}
