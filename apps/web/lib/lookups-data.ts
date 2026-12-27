// The Fields page's lookups, read for one brand (ADR 0043, Decision 7): its own lookups with their
// entries, change logs and the fields that read them, and the sources and dimensions a new lookup
// can name values of (the brand's sources in reports, and the dimensions their bindings carry).
import { customReads, type LookupEntry } from "@backcast/core";
import {
  getBrand,
  listBrandConnections,
  listBrandFields,
  listBrandLookups,
  listEntriesOf,
  listLookupChanges,
  listLookups,
  listMembers,
  reportsReadingKey,
  seesEveryBrand,
  type ScopedTx,
} from "@backcast/db";
import { AD_PROVIDERS, brandDimensions, brandHasValue } from "@backcast/semantic";
import { appNow } from "./clock.ts";
import { addDays, todayIn } from "./overview.ts";
import { providerName } from "./connections.ts";
import { changeLines, stateBefore, type LookupSourceOption, type LookupView } from "./lookups.ts";
import { dimensionLabel } from "./report-view.ts";

/** How far back a brand's own data is looked through for a shared lookup's values. */
const OWN_VALUE_DAYS = 365;

/**
 * The entries of `lookup` to give this person on this brand: all of the brand's own, and all of a
 * workspace lookup's to someone who sees every brand. To anyone else, only a workspace lookup's
 * entries that name a value in the brand's own data, since the rest name other brands' campaigns.
 */
async function entriesShown(
  tx: ScopedTx,
  brandId: string,
  lookup: { source: string; dimension: string; template: boolean },
  entries: LookupEntry[],
  everyBrand: boolean,
): Promise<LookupEntry[]> {
  if (everyBrand || !lookup.template || entries.length === 0) return entries;
  const brand = await getBrand(tx, brandId);
  if (!brand) return [];
  const now = appNow();
  const to = addDays(todayIn(brand.reportingTimeZone, now), -1);
  const has = await brandHasValue(tx, brandId, lookup, addDays(to, 1 - OWN_VALUE_DAYS), to, now);
  return entries.filter((e) => has(e.key));
}

export interface LookupsData {
  lookups: LookupView[];
  sources: LookupSourceOption[];
}

/** A source as the page names it: a provider by its connector's name. */
export const sourceName = (source: string) => providerName(source);

export async function loadLookups(
  tx: ScopedTx,
  brandId: string,
  opts: { formatTime: (at: Date) => string },
): Promise<LookupsData> {
  // The brand's own, and each workspace lookup it inherits: one with no own of its key, on a
  // source the brand has in reports.
  const sources = await lookupSources(tx, brandId);
  const has = new Set(sources.map((s) => s.source));
  const templateKeys = new Set((await listLookups(tx, null, { archived: true })).map((t) => t.key));
  const records = (await listBrandLookups(tx, brandId)).filter(
    (r) => !r.template || has.has(r.source),
  );
  const entries = await listEntriesOf(
    tx,
    records.map((r) => r.id),
  );
  const fields = await listBrandFields(tx, brandId);
  const picked = await pickedDimensionLabels(tx, brandId);
  const names = new Map((await listMembers(tx)).map((m) => [m.userId, m.name ?? m.email]));
  const person = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  const lookups: LookupView[] = [];
  const everyBrand = await seesEveryBrand(tx);
  for (const r of records) {
    const all = entries.get(r.id) ?? [];
    const shown = await entriesShown(tx, brandId, r, all, everyBrand);
    // A workspace lookup's log names every brand's values too: it goes with the entries.
    const changes = r.template && !everyBrand ? [] : await listLookupChanges(tx, r.id);
    const now = { label: r.label, fallback: r.fallback, entries: shown };
    lookups.push({
      id: r.id,
      key: r.key,
      label: r.label,
      source: r.source,
      sourceName: sourceName(r.source),
      dimension: r.dimension,
      dimensionLabel: dimensionLabel(r.dimension, picked),
      fallback: r.fallback,
      entries: shown,
      hiddenEntries: all.length - shown.length,
      archived: r.archivedAt !== null,
      madeBy: person(r.createdBy),
      madeAt: r.createdAt.toISOString(),
      madeAtText: opts.formatTime(r.createdAt),
      changedBy: person(r.updatedBy),
      changedAt: r.updatedAt.toISOString(),
      changedAtText: opts.formatTime(r.updatedAt),
      readers: [
        ...fields
          .filter((f) => customReads(f).includes(r.key))
          .map((f) => `the field “${f.label}”`),
        ...(r.template ? [] : await reportsReadingKey(tx, brandId, r.key)).map(
          (report) => `the report “${report.name}”`,
        ),
      ],
      changes: changes.map((c) => ({
        id: c.id,
        at: c.changedAt.toISOString(),
        atText: opts.formatTime(c.changedAt),
        by: person(c.changedBy),
        lines: changeLines(c.detail),
        undoable: !r.template && stateBefore(now, changes, c.id) !== null,
      })),
      template: r.template,
      overridesTemplate: !r.template && templateKeys.has(r.key),
    });
  }
  return { lookups, sources };
}

/**
 * Each source the brand has in reports with the dimensions a lookup can name: the column
 * dimensions its bindings carry, and an ad platform's campaign name. Never `platform`.
 */
export async function lookupSources(tx: ScopedTx, brandId: string): Promise<LookupSourceOption[]> {
  const bySource = new Map<string, string[]>();
  const labels = new Map<string, string>();
  const add = (source: string, dimension: string) =>
    bySource.set(source, [...(bySource.get(source) ?? []), dimension]);
  const providers = new Set(
    (await listBrandConnections(tx, brandId)).filter((c) => c.inReports).map((c) => c.provider),
  );
  for (const p of [...providers].sort()) if (AD_PROVIDERS.includes(p)) add(p, "campaign_name");
  for (const { dimension, sources, label } of await brandDimensions(tx, brandId)) {
    // A picked dimension (ADR 0044) by the label its platform gave.
    if (label) labels.set(dimension, label);
    for (const s of sources) add(s, dimension);
  }
  return [...bySource]
    .map(([source, dims]) => ({
      source,
      name: sourceName(source),
      dimensions: dims.map((key) => ({ key, label: labels.get(key) ?? dimensionLabel(key) })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The lookups a report's breakdown and filter pickers offer (ADR 0043, Decision 8): the brand's
 * own and the workspace's it inherits, not archived, each under its source, "Form name · Google
 * Analytics 4, from Event".
 */
export async function pickerLookups(
  tx: ScopedTx,
  brandId: string,
): Promise<{ key: string; label: string; name: string }[]> {
  const has = new Set((await lookupSources(tx, brandId)).map((s) => s.source));
  const picked = await pickedDimensionLabels(tx, brandId);
  return (await listBrandLookups(tx, brandId))
    .filter((l) => l.archivedAt === null && (!l.template || has.has(l.source)))
    .map((l) => ({
      key: l.key,
      label: `${l.label} · ${sourceName(l.source)}, from ${dimensionLabel(l.dimension, picked)}`,
      name: l.label,
    }));
}

/**
 * The labels of the dimensions the brand's connections in reports picked (ADR 0044), by key, as
 * their platforms last gave them.
 */
export async function pickedDimensionLabels(
  tx: ScopedTx,
  brandId: string,
): Promise<Map<string, string>> {
  return new Map(
    (await brandDimensions(tx, brandId)).flatMap((d) =>
      d.label === undefined ? [] : [[d.dimension, d.label] as const],
    ),
  );
}

/**
 * The picked dimensions a report's breakdown and filter pickers offer (ADR 0044), each under its
 * one source: "Form ID · Google Analytics 4".
 */
export async function pickerPickedDimensions(
  tx: ScopedTx,
  brandId: string,
): Promise<{ key: string; label: string }[]> {
  return (await brandDimensions(tx, brandId)).flatMap((d) =>
    d.label === undefined
      ? []
      : [{ key: d.dimension, label: `${d.label} · ${sourceName(d.sources[0] ?? "")}` }],
  );
}

/**
 * The names a report shows for the brand's own dimensions: its fields, the dimensions its
 * connections picked (ADR 0044), and its lookups (archived ones too, since they still answer), by
 * key.
 */
export async function brandDimensionNames(
  tx: ScopedTx,
  brandId: string,
): Promise<Map<string, string>> {
  const names = new Map((await listBrandFields(tx, brandId)).map((f) => [f.key, f.label] as const));
  for (const [key, label] of await pickedDimensionLabels(tx, brandId)) {
    if (!names.has(key)) names.set(key, label);
  }
  for (const l of await listBrandLookups(tx, brandId))
    if (!names.has(l.key)) names.set(l.key, l.label);
  return names;
}
