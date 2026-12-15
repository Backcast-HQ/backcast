// Lookup tables (ADR 0043, migration 0085), through the RLS-scoped transaction. Run each inside
// withMember; the caller decides who may change them (owners and admins, as with fields). A lookup
// names one source's dimension's values: nothing here joins or adds across sources.
import {
  customReads,
  diffEntries,
  LookupChangeDetail,
  LookupEdit,
  LookupEntries,
  LookupInput,
  matchKey,
  MAX_LOOKUPS_PER_BRAND,
  sameFallback,
  type FieldOutput,
  type FieldRule,
  type LookupDiff,
  type LookupEntry,
  type LookupFallback,
} from "@backcast/core";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { customDimensions } from "./schema/fields.ts";
import { lookupChanges, lookupEntries, lookupTables } from "./schema/lookups.ts";
import { reports, reportVersions } from "./schema/reports.ts";
import type { ScopedTx } from "./tenant.ts";

/** A change the rules don't allow, in words a person can act on. */
export class LookupError extends Error {
  override readonly name = "LookupError";
}

export interface LookupRecord {
  id: string;
  /** Null for a workspace template. */
  brandId: string | null;
  key: string;
  label: string;
  source: string;
  dimension: string;
  fallback: LookupFallback;
  archivedAt: Date | null;
  createdBy: string | null;
  createdAt: Date;
  updatedBy: string | null;
  updatedAt: Date;
}

export interface LookupChangeRecord {
  id: string;
  detail: LookupChangeDetail;
  changedBy: string | null;
  changedAt: Date;
}

const columns = {
  id: lookupTables.id,
  brandId: lookupTables.brandId,
  key: lookupTables.key,
  label: lookupTables.label,
  source: lookupTables.source,
  dimension: lookupTables.dimension,
  fallback: lookupTables.fallback,
  archivedAt: lookupTables.archivedAt,
  createdBy: lookupTables.createdBy,
  createdAt: lookupTables.createdAt,
  updatedBy: lookupTables.updatedBy,
  updatedAt: lookupTables.updatedAt,
};

function parse(row: Omit<LookupRecord, "fallback"> & { fallback: unknown }): LookupRecord {
  const fallback = LookupEdit.shape.fallback.safeParse(row.fallback);
  return { ...row, fallback: fallback.success ? fallback.data : { kind: "raw" } };
}

function problem(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string {
  const issue = error.issues[0];
  return `${issue?.path.map(String).join(".") || "Lookup"}: ${issue?.message ?? "invalid"}`;
}

/** One brand's own lookups, or the workspace's templates (null), by key. Archived ones on request. */
export async function listLookups(
  tx: ScopedTx,
  brandId: string | null,
  opts: { archived?: boolean } = {},
): Promise<LookupRecord[]> {
  const rows = await tx
    .select(columns)
    .from(lookupTables)
    .where(
      and(
        brandId === null ? isNull(lookupTables.brandId) : eq(lookupTables.brandId, brandId),
        opts.archived ? undefined : isNull(lookupTables.archivedAt),
      ),
    )
    .orderBy(asc(lookupTables.key));
  return rows.map(parse);
}

/**
 * The lookups a brand reports with, by key: its own, and each workspace template it has none of the
 * same key for (ADR 0043, Decision 6). Archived ones too: they still answer queries.
 */
export async function listBrandLookups(
  tx: ScopedTx,
  brandId: string,
): Promise<(LookupRecord & { template: boolean })[]> {
  const rows = (
    await tx
      .select(columns)
      .from(lookupTables)
      .where(or(eq(lookupTables.brandId, brandId), isNull(lookupTables.brandId)))
  ).map(parse);
  const own = new Set(rows.filter((r) => r.brandId !== null).map((r) => r.key));
  return rows
    .filter((r) => r.brandId !== null || !own.has(r.key))
    .map((r) => ({ ...r, template: r.brandId === null }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

export async function getLookup(tx: ScopedTx, id: string): Promise<LookupRecord | null> {
  const [row] = await tx.select(columns).from(lookupTables).where(eq(lookupTables.id, id));
  return row ? parse(row) : null;
}

/** A lookup's entries, by key as saved. */
export async function listLookupEntries(tx: ScopedTx, id: string): Promise<LookupEntry[]> {
  return tx
    .select({ key: lookupEntries.key, value: lookupEntries.value })
    .from(lookupEntries)
    .where(eq(lookupEntries.lookupTableId, id))
    .orderBy(asc(lookupEntries.key));
}

/** Several lookups' entries at once, by lookup id. */
export async function listEntriesOf(
  tx: ScopedTx,
  ids: readonly string[],
): Promise<Map<string, LookupEntry[]>> {
  const out = new Map<string, LookupEntry[]>(ids.map((id) => [id, []]));
  if (ids.length === 0) return out;
  const rows = await tx
    .select({
      id: lookupEntries.lookupTableId,
      key: lookupEntries.key,
      value: lookupEntries.value,
    })
    .from(lookupEntries)
    .where(inArray(lookupEntries.lookupTableId, [...ids]))
    .orderBy(asc(lookupEntries.key));
  for (const r of rows) out.get(r.id)?.push({ key: r.key, value: r.value });
  return out;
}

/** A lookup's change log, newest first. */
export async function listLookupChanges(tx: ScopedTx, id: string): Promise<LookupChangeRecord[]> {
  const rows = await tx
    .select({
      id: lookupChanges.id,
      detail: lookupChanges.detail,
      changedBy: lookupChanges.changedBy,
      changedAt: lookupChanges.changedAt,
    })
    .from(lookupChanges)
    .where(eq(lookupChanges.lookupTableId, id))
    .orderBy(desc(lookupChanges.changedAt), desc(lookupChanges.id));
  return rows.flatMap((r) => {
    const detail = LookupChangeDetail.safeParse(r.detail);
    return detail.success ? [{ ...r, detail: detail.data }] : [];
  });
}

/** Checks entries, trimmed, and refuses blanks, long ones and keys listed twice. */
function checkEntries(entries: readonly LookupEntry[]): LookupEntry[] {
  const parsed = LookupEntries.safeParse(entries);
  if (!parsed.success)
    throw new LookupError(`Entries: ${problem(parsed.error).replace(/^\d+\./, "")}`);
  return parsed.data;
}

/**
 * Refuses a key a custom dimension the brand reports with already has (ADR 0043, Decision 1): a
 * lookup is a field. For a template, any field or template of the workspace with that key.
 */
async function checkKeyFree(tx: ScopedTx, brandId: string | null, key: string): Promise<void> {
  const [field] = await tx
    .select({ id: customDimensions.id })
    .from(customDimensions)
    .where(
      and(
        eq(customDimensions.key, key),
        brandId === null
          ? undefined
          : or(eq(customDimensions.brandId, brandId), isNull(customDimensions.brandId)),
      ),
    )
    .limit(1);
  if (field) throw new LookupError(`There's already a field called ${key}`);
}

async function log(
  tx: ScopedTx,
  workspaceId: string,
  lookupTableId: string,
  detail: LookupChangeDetail,
  by: string | null,
): Promise<void> {
  await tx.insert(lookupChanges).values({
    workspaceId,
    id: randomUUID(),
    lookupTableId,
    action: detail.action,
    detail,
    changedBy: by,
  });
}

const entryRows = (workspaceId: string, lookupTableId: string, entries: readonly LookupEntry[]) =>
  entries.map((e) => ({
    workspaceId,
    lookupTableId,
    key: e.key,
    matchKey: matchKey(e.key),
    value: e.value,
  }));

/** Writes entries in batches, so 10,000 stay under Postgres's parameter limit. */
async function insertEntries(
  tx: ScopedTx,
  rows: ReturnType<typeof entryRows>,
  upsert = false,
): Promise<void> {
  for (let i = 0; i < rows.length; i += 1000) {
    const batch = rows.slice(i, i + 1000);
    const insert = tx.insert(lookupEntries).values(batch);
    await (upsert
      ? insert.onConflictDoUpdate({
          target: [lookupEntries.workspaceId, lookupEntries.lookupTableId, lookupEntries.matchKey],
          set: { key: sql`excluded.key`, value: sql`excluded.value`, updatedAt: sql`now()` },
        })
      : insert);
  }
}

/**
 * Adds a lookup to a brand, or a template to the workspace (`brandId` null), with its entries, and
 * logs it as made. Refused past 50 lookups a brand, on a key a field or another lookup has, and on
 * entries the schema refuses.
 */
export async function createLookup(
  tx: ScopedTx,
  workspaceId: string,
  brandId: string | null,
  input: LookupInput,
  entries: readonly LookupEntry[],
  by: string | null,
): Promise<string> {
  const parsed = LookupInput.safeParse(input);
  if (!parsed.success) throw new LookupError(problem(parsed.error));
  const lookup = parsed.data;
  const list = checkEntries(entries);
  if (brandId !== null) {
    const [{ n } = { n: 0 }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(lookupTables)
      .where(eq(lookupTables.brandId, brandId));
    if (n >= MAX_LOOKUPS_PER_BRAND) {
      throw new LookupError(`A brand can have ${MAX_LOOKUPS_PER_BRAND} lookups, archived included`);
    }
  }
  await checkKeyFree(tx, brandId, lookup.key);
  const id = randomUUID();
  const rows = await tx
    .insert(lookupTables)
    .values({
      workspaceId,
      id,
      brandId,
      key: lookup.key,
      label: lookup.label,
      source: lookup.source,
      dimension: lookup.dimension,
      fallback: lookup.fallback,
      createdBy: by,
      updatedBy: by,
    })
    .onConflictDoNothing({
      target: [lookupTables.workspaceId, lookupTables.brandId, lookupTables.key],
    })
    .returning({ id: lookupTables.id });
  if (rows.length === 0) throw new LookupError(`There's already a lookup called ${lookup.key}`);
  await insertEntries(tx, entryRows(workspaceId, id, list));
  await log(
    tx,
    workspaceId,
    id,
    { action: "created", lookup, counts: { added: list.length, renamed: 0, removed: 0 } },
    by,
  );
  return id;
}

/**
 * Saves a lookup whole: its label and fallback, and its entries as they now stand. Only the
 * changed rows are written, in the caller's transaction, and one change row says what changed:
 * `imported` for a paste or a file, `edited` otherwise. Nothing changed, nothing is logged. False
 * when there's no such lookup.
 */
export async function updateLookup(
  tx: ScopedTx,
  id: string,
  edit: LookupEdit,
  entries: readonly LookupEntry[],
  by: string | null,
  action: "edited" | "imported" = "edited",
): Promise<boolean> {
  const parsed = LookupEdit.safeParse(edit);
  if (!parsed.success) throw new LookupError(problem(parsed.error));
  const list = checkEntries(entries);
  const [row] = await tx
    .select({
      workspaceId: lookupTables.workspaceId,
      label: lookupTables.label,
      fallback: lookupTables.fallback,
    })
    .from(lookupTables)
    .where(eq(lookupTables.id, id))
    .for("update");
  if (!row) return false;
  const before = await listLookupEntries(tx, id);
  const fallback = LookupEdit.shape.fallback.parse(row.fallback);
  const diff: Partial<LookupDiff> = diffEntries(before, list) ?? {};
  if (row.label !== parsed.data.label) diff.label = { from: row.label, to: parsed.data.label };
  if (!sameFallback(fallback, parsed.data.fallback)) {
    diff.fallback = { from: fallback, to: parsed.data.fallback };
  }
  if (Object.keys(diff).length === 0) return true;
  const after = new Map(list.map((e) => [matchKey(e.key), e]));
  const gone = before.filter((e) => !after.has(matchKey(e.key))).map((e) => matchKey(e.key));
  for (let i = 0; i < gone.length; i += 1000) {
    await tx
      .delete(lookupEntries)
      .where(
        and(
          eq(lookupEntries.lookupTableId, id),
          inArray(lookupEntries.matchKey, gone.slice(i, i + 1000)),
        ),
      );
  }
  const was = new Map(before.map((e) => [matchKey(e.key), e]));
  const changed = list.filter((e) => {
    const old = was.get(matchKey(e.key));
    return !old || old.value !== e.value || old.key !== e.key;
  });
  await insertEntries(tx, entryRows(row.workspaceId, id, changed), true);
  await tx
    .update(lookupTables)
    .set({ ...parsed.data, updatedBy: by, updatedAt: sql`now()` })
    .where(eq(lookupTables.id, id));
  await log(
    tx,
    row.workspaceId,
    id,
    { action, counts: { added: 0, renamed: 0, removed: 0 }, ...diff },
    by,
  );
  return true;
}

/** Archives or restores a lookup, logged. False when there's no such lookup. */
export async function setLookupArchived(
  tx: ScopedTx,
  id: string,
  archived: boolean,
  by: string | null,
): Promise<boolean> {
  const rows = await tx
    .update(lookupTables)
    .set({ archivedAt: archived ? sql`now()` : null, updatedBy: by, updatedAt: sql`now()` })
    .where(
      and(
        eq(lookupTables.id, id),
        archived ? isNull(lookupTables.archivedAt) : sql`${lookupTables.archivedAt} is not null`,
      ),
    )
    .returning({ workspaceId: lookupTables.workspaceId });
  const [row] = rows;
  if (!row) return (await getLookup(tx, id)) !== null;
  await log(tx, row.workspaceId, id, { action: archived ? "archived" : "restored" }, by);
  return true;
}

/** Whether a rule or fallback reads a key. */
const reads = (f: { rules: readonly FieldRule[]; fallback: FieldOutput | null }, key: string) =>
  customReads(f).includes(key);

/**
 * The reports that read a key as a group or filter (ADR 0043, Decision 6), in their draft or any
 * saved version: the brand's, or every brand's for a workspace lookup (null). Matched as a quoted
 * string anywhere in the definition, so a title that is exactly the key counts too: it can only
 * keep a lookup from being deleted, never let one go that's read.
 */
export async function reportsReadingKey(
  tx: ScopedTx,
  brandId: string | null,
  key: string,
): Promise<{ id: string; name: string }[]> {
  const needle = JSON.stringify(key);
  const brand = brandId === null ? undefined : eq(reports.brandId, brandId);
  const reads = (column: typeof reports.definition | typeof reportVersions.definition) =>
    sql`position(${needle} in ${column}::text) > 0`;
  const drafts = await tx
    .select({ id: reports.id, name: reports.name })
    .from(reports)
    .where(and(brand, reads(reports.definition)));
  const versions = await tx
    .selectDistinct({ id: reports.id, name: reports.name })
    .from(reportVersions)
    .innerJoin(
      reports,
      and(
        eq(reports.workspaceId, reportVersions.workspaceId),
        eq(reports.id, reportVersions.reportId),
      ),
    )
    .where(and(brand, reads(reportVersions.definition)));
  const byId = new Map([...drafts, ...versions].map((r) => [r.id, r]));
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Deletes a lookup nothing reads, with its entries and change log. A lookup a field, a report or
 * a saved version of one reads can only be archived (ADR 0043, Decision 6). False when there's no
 * such lookup.
 */
export async function deleteLookup(tx: ScopedTx, id: string): Promise<boolean> {
  const lookup = await getLookup(tx, id);
  if (!lookup) return false;
  const fields = await tx
    .select({
      key: customDimensions.key,
      rules: customDimensions.rules,
      fallback: customDimensions.fallback,
    })
    .from(customDimensions)
    .where(
      lookup.brandId === null
        ? undefined
        : or(eq(customDimensions.brandId, lookup.brandId), isNull(customDimensions.brandId)),
    );
  const reader = fields.find((f) =>
    reads(
      { rules: f.rules as FieldRule[], fallback: (f.fallback ?? null) as FieldOutput | null },
      lookup.key,
    ),
  );
  if (reader) {
    throw new LookupError(`${reader.key} reads ${lookup.key}: archive it instead`);
  }
  const [report] = await reportsReadingKey(tx, lookup.brandId, lookup.key);
  if (report) {
    throw new LookupError(`The report “${report.name}” reads ${lookup.key}: archive it instead`);
  }
  await tx.delete(lookupTables).where(eq(lookupTables.id, id));
  return true;
}

/**
 * Resets a brand's lookup to the workspace template of the same key (ADR 0043, Decision 6): the
 * brand's own lookup, its entries and its change log go, and the template applies again. A field
 * reading the key keeps reading it, now the template's. False when the lookup isn't a brand's or
 * no template has its key.
 */
export async function resetLookup(tx: ScopedTx, id: string): Promise<boolean> {
  const lookup = await getLookup(tx, id);
  if (!lookup || lookup.brandId === null) return false;
  const [template] = await tx
    .select({ id: lookupTables.id })
    .from(lookupTables)
    .where(and(isNull(lookupTables.brandId), eq(lookupTables.key, lookup.key)))
    .limit(1);
  if (!template) return false;
  await tx.delete(lookupTables).where(eq(lookupTables.id, id));
  return true;
}
