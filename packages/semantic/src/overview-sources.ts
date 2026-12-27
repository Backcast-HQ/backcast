// What a brand's Overview and starters read (ADR 0042): each catalog metric a starter names becomes
// its one source, or a key per source where the brand has several. Never a total Backcast made.
import { listBrandConnections, type ScopedTx } from "@backcast/db";
import type { StarterSources } from "@backcast/reporting";
import { providerName } from "./provider-names.ts";
import { bareKeyReads, metricSources } from "./sources.ts";

/**
 * Starter metrics for a brand with these providers in reports. A metric reads its sources as the
 * bare key did: one is rewritten to that source, several become a key each, and a total no one
 * source answers (whole-store ROAS, cost per order, cost per lead) is left out: only a team's
 * custom metric can make one (ADR 0045). A metric the brand has no source of keeps its tile only
 * where one source alone answers it, or where one is the usual source (leads: GA4's, beside
 * CallRail's, ADR 0049).
 */
const USUAL_SOURCE: Readonly<Record<string, string>> = { leads: "ga4" };

export function starterSources(providers: ReadonlySet<string>): StarterSources {
  return {
    keys: (metric) => {
      const has = metricSources(metric) ?? [];
      const read = bareKeyReads(metric, providers);
      if (read.length > 0) {
        return read.every((p) => has.includes(p)) ? read.map((p) => `${metric}@${p}`) : [];
      }
      // A metric the brand has no source of yet, which only one source could ever answer
      // (revenue from Shopify, leads from GA4), keeps its tile, saying it has no source yet.
      const only = bareKeyReads(metric, new Set(has));
      if (only.length === 1 && only[0] !== undefined) return [`${metric}@${only[0]}`];
      const usual = USUAL_SOURCE[metric];
      return usual !== undefined && only.includes(usual) ? [`${metric}@${usual}`] : [];
    },
    name: providerName,
  };
}

/** The brand's sources in reports, as the starters read them now. */
export async function brandStarterSources(tx: ScopedTx, brandId: string): Promise<StarterSources> {
  const connections = await listBrandConnections(tx, brandId);
  const providers = new Set(connections.filter((c) => c.inReports).map((c) => c.provider));
  return starterSources(providers);
}
