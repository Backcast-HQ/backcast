// Every source's own fields on the Fields page (ADR 0044, Decisions 1, 3 and 11): a source's
// catalog as its connections' platforms give it, and a pick planned from it, checked, keyed and
// shaped for `saveFieldPick`. Pure, apart from what the caller passes in, so it's tested without a
// platform. The server actions in fields/source-field-actions.ts reach the platform and the
// database; nothing here sends a credential anywhere.
import {
  FieldPickFields,
  pickedDimensionKey,
  pickedMetricKey,
  type PickFamilyMetrics,
} from "@backcast/core";
import {
  entryProblem,
  familyMetricKeys,
  fieldKeyName,
  pickKey,
  pickShapeProblem,
  type ConnectorDefinition,
  type FieldAggregation,
  type FieldEntry,
  type FieldKind,
  type FieldType,
  type PickedField,
} from "@backcast/connectors-sdk";

/** One field of a source's catalog, as the picker lists it. Labels are data, never markup. */
export interface CatalogField {
  /** The platform's own id. */
  id: string;
  kind: FieldKind;
  label: string;
  description: string | null;
  /** The platform's own category; "Other" when it gives none. */
  group: string;
  family: string;
  type: FieldType | null;
  aggregation: FieldAggregation | null;
  /** The key Backcast asks for it by: `ga4.custom_event.form_id`, `field.scrolled_users@ga4`. */
  key: string;
  /** A standard field, landed already. */
  standard: boolean;
  /** Why it can't be picked, in words, or null. */
  problem: string | null;
  /** The source's connections whose catalogs offer it, by id. */
  connections: string[];
}

/** What reading one connection's catalog gave. */
export interface ConnectionCatalog {
  connectionId: string;
  entries: readonly FieldEntry[];
}

/** The group a field without one is listed under. */
export const OTHER_GROUP = "Other";

/** A field's Backcast key (Decision 8): a dimension by its provider, a metric by its one source. */
export function catalogKey(provider: string, entry: Pick<FieldEntry, "id" | "keyName" | "kind">) {
  const name = fieldKeyName(entry);
  return entry.kind === "dimension"
    ? pickedDimensionKey(provider, name)
    : pickedMetricKey(name, provider);
}

/**
 * A source's catalog from each of its connections': one field per platform id, with the
 * connections offering it, grouped by the platform's groups and sorted by label within them. A
 * field one connection can't offer (a blocked metric) keeps the first reason any gives.
 */
export function mergeCatalogs(
  provider: string,
  catalogs: readonly ConnectionCatalog[],
): CatalogField[] {
  const byId = new Map<string, CatalogField>();
  for (const { connectionId, entries } of catalogs) {
    for (const entry of entries) {
      const problem = entryProblem(entry);
      const seen = byId.get(entry.id);
      if (seen) {
        seen.connections.push(connectionId);
        seen.problem ??= problem;
        continue;
      }
      byId.set(entry.id, {
        id: entry.id,
        kind: entry.kind,
        label: entry.label,
        description: entry.description ?? null,
        group: entry.group ?? OTHER_GROUP,
        family: entry.family,
        type: entry.type ?? null,
        aggregation: entry.aggregation ?? null,
        key: entry.standard?.key ?? catalogKey(provider, entry),
        standard: entry.standard !== undefined,
        problem,
        connections: [connectionId],
      });
    }
  }
  return [...byId.values()].sort(
    (a, b) =>
      groupRank(a.group) - groupRank(b.group) ||
      a.group.localeCompare(b.group) ||
      a.label.localeCompare(b.label) ||
      a.id.localeCompare(b.id),
  );
}

const groupRank = (group: string) => (group === OTHER_GROUP ? 1 : 0);

/** A pick planned on one connection: what `saveFieldPick` stores and `check` is asked. */
export interface PlannedPick {
  pickKey: string;
  /** As the connector's `check` takes them. */
  picked: PickedField[];
  /** As stored, each with its Backcast key. */
  fields: FieldPickFields;
  /** A dimension pick's family metrics; none for a metric pick. */
  familyMetrics: PickFamilyMetrics;
}

/**
 * Plans a pick of these field ids on one connection from its catalog: one metric, or one to four
 * dimensions of one family (Decision 3). Refused, in words, when a field isn't in the catalog,
 * can't be offered (personal data, standard, blocked, a rate) or the fields can't land together.
 */
export function planPick(
  connector: Pick<ConnectorDefinition<unknown, unknown>, "fields">,
  provider: string,
  catalog: readonly FieldEntry[],
  ids: readonly string[],
): { ok: true; pick: PlannedPick } | { ok: false; reason: string } {
  const support = connector.fields;
  if (!support) return { ok: false, reason: "This source offers its standard fields only." };
  const entries: FieldEntry[] = [];
  for (const id of new Set(ids)) {
    const entry = catalog.find((e) => e.id === id);
    if (!entry) return { ok: false, reason: `This account doesn't offer ${id} any more.` };
    const problem = entryProblem(entry);
    if (problem) return { ok: false, reason: `${entry.label}: ${problem}` };
    entries.push(entry);
  }
  const picked: PickedField[] = entries.map((e) => ({
    id: e.id,
    kind: e.kind,
    family: e.family,
    label: e.label,
    ...(e.type === undefined ? {} : { type: e.type }),
    ...(e.unit === undefined ? {} : { unit: e.unit }),
    ...(e.aggregation === undefined ? {} : { aggregation: e.aggregation }),
  }));
  const shape = pickShapeProblem(picked, support.families);
  if (shape) return { ok: false, reason: `These can't be picked together: ${shape}.` };
  const fields = FieldPickFields.safeParse(
    picked.map((f, i) => ({ ...f, key: catalogKey(provider, entries[i] as FieldEntry) })),
  );
  if (!fields.success) return { ok: false, reason: "These can't be picked together." };
  const family = support.families.find((f) => f.id === picked[0]?.family);
  return {
    ok: true,
    pick: {
      pickKey: pickKey(picked.map((f) => f.id)),
      picked,
      fields: fields.data,
      familyMetrics: picked[0]?.kind === "dimension" && family ? familyMetricKeys(family) : {},
    },
  };
}

/**
 * Why a field can't be picked on a second connection of its source, or null: two connections'
 * picks of one key are read as one source (ADR 0042), so they must add up the same way.
 */
export function mismatch(
  field: { label: string; type?: string | undefined; aggregation?: string | undefined },
  other: { type?: string | undefined; aggregation?: string | undefined },
  otherName: string,
): string | null {
  if ((field.type ?? null) !== (other.type ?? null)) {
    return `${field.label} is a different kind of value on ${otherName}, so the two can't be read as one source.`;
  }
  if ((field.aggregation ?? null) !== (other.aggregation ?? null)) {
    return `${field.label} adds up differently on ${otherName}, so the two can't be read as one source.`;
  }
  return null;
}

/** A pick's status as stored (Decision 11). */
export type PickStatusName = "backfilling" | "live" | "paused" | "missing";

/** A pick as the source's card lists it. Labels are the platform's: data, never markup. */
export interface SourcePickView {
  connectionId: string;
  connectionName: string;
  pickKey: string;
  /** Its fields' labels, a combination's joined with " × ". */
  label: string;
  kind: "dimension" | "combination" | "metric";
  /** Each field's Backcast key, as reports ask for it. */
  keys: string[];
  status: PickStatusName;
  /** Status and refresh in words: "Live · updates every 4 hours". */
  statusText: string;
}

/** One source in reports with fields to pick, its connections and their picks. */
export interface SourceCardView {
  provider: string;
  name: string;
  connections: { id: string; name: string }[];
  picks: SourcePickView[];
}

/** How a pick's refresh reads, when slower than every sync (Decision 6). */
export function cadenceText(hours: number | null): string | null {
  if (hours === null) return null;
  return hours >= 24 ? "updates daily" : `updates every ${hours} hours`;
}

/**
 * What a pick's status badge doesn't say, for its card: how often it updates, that it's
 * backfilling, or that it stopped landing and why, its rows still answering.
 */
export function pickStatusText(
  pick: { status: PickStatusName; cadenceHours: number | null; missingSince: string | null },
  source: string,
): string {
  const cadence = cadenceText(pick.cadenceHours);
  switch (pick.status) {
    case "live":
      return cadence ? cadence[0]?.toUpperCase() + cadence.slice(1) : "Updates with every sync";
    case "backfilling":
      return `Backfilling the last year${cadence ? ` · ${cadence}` : ""}`;
    case "paused":
      return "Not landing. Its rows still answer.";
    case "missing":
      return `${source} no longer has it${pick.missingSince ? ` (since ${pick.missingSince})` : ""}. Its rows still answer.`;
  }
}

/** Whether to offer "Pick on every account", on by default: several connections offer the field. */
export function everyAccountDefault(field: Pick<CatalogField, "connections">): boolean {
  return field.connections.length > 1;
}

/** Fields whose label, id or group holds every word of the search, ignoring case. */
export function filterFields(fields: readonly CatalogField[], query: string): CatalogField[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...fields];
  return fields.filter((f) => {
    const text = `${f.label} ${f.id} ${f.group}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
