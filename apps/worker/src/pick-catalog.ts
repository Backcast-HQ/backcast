// The daily catalog read of a connection's picks (ADR 0044, Decision 10): once a day, before its
// picks are read, the connector's catalog says which picked fields the platform still has. A pick
// whose fields are all there is seen (and a missing one comes back); one with a field gone is
// missing from today. Each dimension pick's family metrics are written again from the connector's
// families, so a key a release adds reaches picks saved before it. A failed read fails nothing:
// the picks are read as they stand, and the next run asks again.
import {
  familyMetricKeys,
  type ConnectorContext,
  type ConnectorDefinition,
  type FieldEntry,
} from "@backcast/connectors-sdk";

/** How often a connection's catalog is read for its picks. */
export const CATALOG_EVERY_MS = 24 * 60 * 60 * 1000;

/** A pick as stored, as much of it as the catalog read needs. */
export interface StoredPick {
  pickKey: string;
  fields: readonly { id: string; kind: string; family: string }[];
  lastSeenAt: Date | null;
}

export interface PickCatalogRead {
  seen: string[];
  missing: string[];
  /** Each dimension pick's family metrics by catalog key, by pick key. */
  familyMetrics: Map<string, Record<string, string>>;
}

/** Whether a pick hasn't been checked against the catalog in the last day. */
export function catalogDue(picks: readonly StoredPick[], now: Date): boolean {
  return picks.some(
    (p) => p.lastSeenAt === null || now.getTime() - p.lastSeenAt.getTime() >= CATALOG_EVERY_MS,
  );
}

/** What a catalog says of the picks: pure, so it's tested without a platform. */
export function judgePicks(
  connector: Pick<ConnectorDefinition, "fields">,
  picks: readonly StoredPick[],
  catalog: readonly FieldEntry[],
): PickCatalogRead {
  // A field the platform renamed is still there under its new id (GA4's deprecatedApiNames).
  const offered = new Set(catalog.flatMap((e) => [e.id, ...(e.replaces ?? [])]));
  const families = connector.fields?.families ?? [];
  const out: PickCatalogRead = { seen: [], missing: [], familyMetrics: new Map() };
  for (const pick of picks) {
    (pick.fields.every((f) => offered.has(f.id)) ? out.seen : out.missing).push(pick.pickKey);
    const first = pick.fields[0];
    const family = families.find((f) => f.id === first?.family);
    if (first?.kind === "dimension" && family) {
      out.familyMetrics.set(pick.pickKey, familyMetricKeys(family));
    }
  }
  return out;
}

/** Reads the connector's catalog and judges the picks by it; null when the read fails. */
export async function readPickCatalog(
  connector: ConnectorDefinition,
  ctx: ConnectorContext<unknown, unknown>,
  picks: readonly StoredPick[],
  log: (message: string, fields: Record<string, unknown>) => void,
): Promise<PickCatalogRead | null> {
  if (!connector.fields || picks.length === 0) return null;
  try {
    return judgePicks(connector, picks, await connector.fields.catalog(ctx));
  } catch (error) {
    log("the picked fields' catalog couldn't be read", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
