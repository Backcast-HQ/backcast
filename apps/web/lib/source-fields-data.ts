// What reads a brand's picked fields (ADR 0044, Decision 10), read inside the workspace: a pick
// something reads can only be paused, never removed, since removing it deletes its rows.
import { builtInReads } from "@backcast/core";
import {
  listBrandConnections,
  listBrandFields,
  listBrandLookups,
  listFieldPicks,
  readersOfMetric,
  readersText,
  type FieldPick,
  type ScopedTx,
} from "@backcast/db";
import { providerName } from "./connections.ts";
import { providerSetup } from "./connectors.ts";
import { pickStatusText, type SourceCardView } from "./source-fields.ts";

/**
 * The Fields page's "From your sources" (ADR 0044, Decision 11): one card per source in reports
 * whose connector offers fields to pick, by name, each with its connections in reports and every
 * pick on them, oldest first. A pick on a connection taken out of reports isn't listed.
 */
export async function loadSourceFields(
  tx: ScopedTx,
  brandId: string,
  opts: { formatDay: (at: Date) => string },
): Promise<SourceCardView[]> {
  const live = (await listBrandConnections(tx, brandId)).filter(
    (c) => c.inReports && providerSetup(c.provider)?.connector.fields,
  );
  const picks = await listFieldPicks(tx, brandId);
  const cards = new Map<string, SourceCardView>();
  for (const c of live) {
    const card = cards.get(c.provider) ?? {
      provider: c.provider,
      name: providerName(c.provider),
      connections: [],
      picks: [],
    };
    card.connections.push({ id: c.id, name: c.name });
    cards.set(c.provider, card);
  }
  for (const p of picks) {
    const connection = live.find((c) => c.id === p.connectionId);
    const card = connection ? cards.get(connection.provider) : undefined;
    if (!connection || !card) continue;
    card.picks.push({
      connectionId: p.connectionId,
      connectionName: connection.name,
      pickKey: p.pickKey,
      label: p.fields.map((f) => f.label || f.id).join(" × "),
      kind:
        p.fields[0]?.kind === "metric"
          ? "metric"
          : p.fields.length > 1
            ? "combination"
            : "dimension",
      keys: p.fields.map((f) => f.key),
      status: p.status,
      statusText: pickStatusText(
        {
          status: p.status,
          cadenceHours: p.cadenceHours,
          missingSince: p.missingSince ? opts.formatDay(p.missingSince) : null,
        },
        card.name,
      ),
    });
  }
  return [...cards.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * What reads a pick's fields in the brand, in words ("the report “Leads” and the field “Form
 * kind”"), or null when nothing does: its reports (drafts and versions), targets, custom metrics
 * and blends by each field's key, and for a dimension the brand's fields and lookups that read
 * it. A field another pick on the same connection still lands (a combination holding the form,
 * the form's own pick) isn't the removed pick's to answer for.
 */
export async function pickReaders(
  tx: ScopedTx,
  brandId: string,
  pick: Pick<FieldPick, "connectionId" | "pickKey" | "fields">,
  picks: readonly Pick<FieldPick, "connectionId" | "pickKey" | "fields">[],
): Promise<string | null> {
  const kept = new Set(
    picks
      .filter((p) => p.connectionId === pick.connectionId && p.pickKey !== pick.pickKey)
      .flatMap((p) => p.fields.map((f) => f.key)),
  );
  const keys = pick.fields.map((f) => f.key).filter((k) => !kept.has(k));
  if (keys.length === 0) return null;
  const fields = await listBrandFields(tx, brandId);
  const byKey = new Map(fields.map((f) => [f.key, f] as const));
  const lookups = await listBrandLookups(tx, brandId);
  const said: string[] = [];
  for (const key of keys) {
    const metric = readersText(await readersOfMetric(tx, brandId, key));
    if (metric) said.push(metric);
    const reading = fields.filter((f) => builtInReads(byKey, f.key).includes(key));
    if (reading.length > 0) {
      said.push(
        `${reading.length === 1 ? "the field" : "the fields"} ${reading.map((f) => `“${f.label}”`).join(", ")}`,
      );
    }
    const named = lookups.filter((l) => l.dimension === key);
    if (named.length > 0) {
      said.push(
        `${named.length === 1 ? "the lookup" : "the lookups"} ${named.map((l) => `“${l.label}”`).join(", ")}`,
      );
    }
  }
  return said.length > 0 ? [...new Set(said)].join(" and ") : null;
}
