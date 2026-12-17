// Custom dimensions (ADR 0014, migration 0026), through the RLS-scoped transaction. Run each inside
// withMember; the caller decides which roles may change them. A change that would leave a field
// reading one that's missing, disabled or itself throws FieldRuleError after writing, so the
// caller's transaction rolls it back.
import {
  customReads,
  FieldDefinition,
  FieldKey,
  FieldOutput,
  FieldRule,
  referenceProblem,
} from "@backcast/core";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { customDimensions } from "./schema/fields.ts";
import { lookupTables } from "./schema/lookups.ts";
import { brands } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

/** A change the rules don't allow, in words a person can act on. */
export class FieldRuleError extends Error {
  override readonly name = "FieldRuleError";
}

export interface CustomField extends FieldDefinition {
  id: string;
  key: string;
  enabled: boolean;
  /** Null for a workspace template. */
  brandId: string | null;
  updatedAt: Date;
}

/** A field as one brand sees it: its own, or a workspace template it inherits. */
export interface BrandField extends CustomField {
  /** `brand`: the brand's own field. `template`: inherited from the workspace. */
  source: "brand" | "template";
  /** For the brand's own field: whether a workspace template of the same key exists. */
  overridesTemplate: boolean;
}

const Stored = z.object({ rules: z.array(FieldRule), fallback: FieldOutput.nullable() });

const columns = {
  id: customDimensions.id,
  brandId: customDimensions.brandId,
  key: customDimensions.key,
  label: customDimensions.label,
  rules: customDimensions.rules,
  fallback: customDimensions.fallback,
  enabled: customDimensions.enabled,
  updatedAt: customDimensions.updatedAt,
};

function parse(row: {
  id: string;
  brandId: string | null;
  key: string;
  label: string;
  rules: unknown;
  fallback: unknown;
  enabled: boolean;
  updatedAt: Date;
}): CustomField {
  const { rules, fallback } = Stored.parse({ rules: row.rules, fallback: row.fallback ?? null });
  return { ...row, rules, fallback };
}

/** The workspace's templates, by key. */
export async function listFieldTemplates(tx: ScopedTx): Promise<CustomField[]> {
  const rows = await tx
    .select(columns)
    .from(customDimensions)
    .where(isNull(customDimensions.brandId))
    .orderBy(asc(customDimensions.key));
  return rows.map(parse);
}

/**
 * The fields a brand reports with, by key: its own, and each workspace template it has no field
 * of the same key for.
 */
export async function listBrandFields(tx: ScopedTx, brandId: string): Promise<BrandField[]> {
  const rows = (
    await tx
      .select(columns)
      .from(customDimensions)
      .where(sql`${customDimensions.brandId} = ${brandId} or ${customDimensions.brandId} is null`)
  ).map(parse);
  const own = new Map(rows.filter((r) => r.brandId !== null).map((r) => [r.key, r]));
  const templates = new Map(rows.filter((r) => r.brandId === null).map((r) => [r.key, r]));
  const fields: BrandField[] = [];
  for (const [key, field] of own) {
    fields.push({ ...field, source: "brand", overridesTemplate: templates.has(key) });
  }
  for (const [key, field] of templates) {
    if (!own.has(key)) fields.push({ ...field, source: "template", overridesTemplate: false });
  }
  return fields.sort((a, b) => a.key.localeCompare(b.key));
}

/** Throws FieldRuleError when a field in the scope reads one that's missing, disabled or itself. */
function checkScope(
  fields: readonly CustomField[],
  scope: string,
  lookups: readonly string[] = [],
): void {
  const byKey = new Map<string, Pick<CustomField, "rules" | "fallback" | "enabled">>(
    fields.map((f) => [f.key, f]),
  );
  // A field may read a lookup (ADR 0043), which reads none of the brand's fields.
  for (const key of lookups) {
    if (!byKey.has(key)) byKey.set(key, { rules: [], fallback: null, enabled: true });
  }
  const problem = referenceProblem(byKey);
  if (problem) throw new FieldRuleError(`${scope}${problem}`);
  for (const f of fields) {
    if (!f.enabled) continue;
    for (const read of customReads(f)) {
      if (byKey.get(read)?.enabled === false) {
        throw new FieldRuleError(`${scope}${f.key} reads ${read}, which is turned off`);
      }
    }
  }
}

/**
 * Checks every scope a change to `brandId`'s fields (or, for null, the templates) can reach: the
 * brand alone, or the templates and every brand that inherits them.
 */
async function checkAfterChange(tx: ScopedTx, brandId: string | null): Promise<void> {
  // One check at a time per workspace. Each statement after the lock sees what the changes that
  // went first committed, so two changes that are fine alone (removing a field, and adding one
  // that reads it) can't both pass.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('custom_dimensions:' || app_workspace_id()::text, 0))`,
  );
  const lookupsOf = async (brand: string | null) =>
    (
      await tx
        .select({ key: lookupTables.key })
        .from(lookupTables)
        .where(
          brand === null
            ? isNull(lookupTables.brandId)
            : or(eq(lookupTables.brandId, brand), isNull(lookupTables.brandId)),
        )
    ).map((l) => l.key);
  if (brandId !== null) {
    checkScope(await listBrandFields(tx, brandId), "", await lookupsOf(brandId));
    return;
  }
  checkScope(await listFieldTemplates(tx), "Workspace defaults: ", await lookupsOf(null));
  const all = await tx.select({ id: brands.id, name: brands.name }).from(brands);
  for (const brand of all) {
    checkScope(await listBrandFields(tx, brand.id), `${brand.name}: `, await lookupsOf(brand.id));
  }
}

export interface FieldInput extends FieldDefinition {
  key: string;
  enabled?: boolean;
}

function validate(input: FieldInput): FieldDefinition & { key: string } {
  const key = FieldKey.safeParse(input.key);
  if (!key.success) throw new FieldRuleError(`Key: ${key.error.issues[0]?.message ?? "invalid"}`);
  const def = FieldDefinition.safeParse({
    label: input.label,
    rules: input.rules,
    fallback: input.fallback,
  });
  if (!def.success) {
    const issue = def.error.issues[0];
    throw new FieldRuleError(`${issue?.path.join(".") || "Field"}: ${issue?.message ?? "invalid"}`);
  }
  return { key: key.data, ...def.data };
}

/**
 * Adds a field to a brand, or a template to the workspace (`brandId` null). A brand's field with a
 * template's key overrides it. A key the brand (or the workspace's templates) already has is
 * refused.
 */
export async function createField(
  tx: ScopedTx,
  workspaceId: string,
  brandId: string | null,
  input: FieldInput,
): Promise<string> {
  const field = validate(input);
  // A lookup is a field (ADR 0043): its key is taken too.
  const [lookup] = await tx
    .select({ id: lookupTables.id })
    .from(lookupTables)
    .where(
      and(
        eq(lookupTables.key, field.key),
        brandId === null
          ? undefined
          : or(eq(lookupTables.brandId, brandId), isNull(lookupTables.brandId)),
      ),
    )
    .limit(1);
  if (lookup) throw new FieldRuleError(`There's already a lookup called ${field.key}`);
  const id = randomUUID();
  const rows = await tx
    .insert(customDimensions)
    .values({
      workspaceId,
      id,
      brandId,
      key: field.key,
      label: field.label,
      rules: field.rules,
      fallback: field.fallback,
      enabled: input.enabled ?? true,
    })
    .onConflictDoNothing({
      target: [customDimensions.workspaceId, customDimensions.brandId, customDimensions.key],
    })
    .returning({ id: customDimensions.id });
  if (rows.length === 0) throw new FieldRuleError(`There's already a field called ${field.key}`);
  await checkAfterChange(tx, brandId);
  return id;
}

/** Changes a field's label, rules and fallback. Its key stays. False when there's no such field. */
export async function updateField(
  tx: ScopedTx,
  id: string,
  definition: FieldDefinition,
): Promise<boolean> {
  const [row] = await tx
    .select({ key: customDimensions.key, brandId: customDimensions.brandId })
    .from(customDimensions)
    .where(eq(customDimensions.id, id));
  if (!row) return false;
  const field = validate({ key: row.key, ...definition });
  await tx
    .update(customDimensions)
    .set({
      label: field.label,
      rules: field.rules,
      fallback: field.fallback,
      updatedAt: sql`now()`,
    })
    .where(eq(customDimensions.id, id));
  await checkAfterChange(tx, row.brandId);
  return true;
}

/**
 * Turns a brand's field on or off. Turning off an inherited template gives the brand its own copy,
 * turned off, so other brands keep it. False when the brand has no field of that key.
 */
export async function setBrandFieldEnabled(
  tx: ScopedTx,
  workspaceId: string,
  brandId: string,
  key: string,
  enabled: boolean,
): Promise<boolean> {
  const field = (await listBrandFields(tx, brandId)).find((f) => f.key === key);
  if (!field) return false;
  if (field.source === "brand") {
    await tx
      .update(customDimensions)
      .set({ enabled, updatedAt: sql`now()` })
      .where(eq(customDimensions.id, field.id));
  } else if (field.enabled !== enabled) {
    await createField(tx, workspaceId, brandId, { ...field, enabled });
  }
  await checkAfterChange(tx, brandId);
  return true;
}

/** Turns a workspace template on or off for every brand that inherits it. */
export async function setTemplateEnabled(
  tx: ScopedTx,
  id: string,
  enabled: boolean,
): Promise<boolean> {
  const rows = await tx
    .update(customDimensions)
    .set({ enabled, updatedAt: sql`now()` })
    .where(and(eq(customDimensions.id, id), isNull(customDimensions.brandId)))
    .returning({ id: customDimensions.id });
  if (rows.length === 0) return false;
  await checkAfterChange(tx, null);
  return true;
}

/**
 * Deletes a field. For a brand's field that overrides a template, this is the reset: the template
 * applies again. Refused while another field reads it and nothing would take its place.
 */
export async function deleteField(tx: ScopedTx, id: string): Promise<boolean> {
  const rows = await tx
    .delete(customDimensions)
    .where(eq(customDimensions.id, id))
    .returning({ brandId: customDimensions.brandId });
  const [row] = rows;
  if (!row) return false;
  await checkAfterChange(tx, row.brandId);
  return true;
}

/**
 * Copies another brand's own fields (not the templates it inherits) to this one. A key this brand
 * already has is skipped, or replaced with `replace`. Returns the keys copied and skipped.
 */
export async function copyBrandFields(
  tx: ScopedTx,
  workspaceId: string,
  fromBrandId: string,
  toBrandId: string,
  opts: { replace?: boolean; keys?: readonly string[] } = {},
): Promise<{ copied: string[]; skipped: string[] }> {
  if (fromBrandId === toBrandId) throw new FieldRuleError("Pick another brand to copy from");
  const from = (await listBrandFields(tx, fromBrandId)).filter(
    (f) => f.source === "brand" && (!opts.keys || opts.keys.includes(f.key)),
  );
  const mine = new Map(
    (await listBrandFields(tx, toBrandId))
      .filter((f) => f.source === "brand")
      .map((f) => [f.key, f]),
  );
  const copied: string[] = [];
  const skipped: string[] = [];
  for (const field of from) {
    const existing = mine.get(field.key);
    const definition = { label: field.label, rules: field.rules, fallback: field.fallback };
    if (existing && !opts.replace) {
      skipped.push(field.key);
      continue;
    }
    if (existing) {
      await tx
        .update(customDimensions)
        .set({ ...definition, enabled: field.enabled, updatedAt: sql`now()` })
        .where(eq(customDimensions.id, existing.id));
    } else {
      await tx.insert(customDimensions).values({
        workspaceId,
        id: randomUUID(),
        brandId: toBrandId,
        key: field.key,
        ...definition,
        enabled: field.enabled,
      });
    }
    copied.push(field.key);
  }
  await checkAfterChange(tx, toBrandId);
  return { copied, skipped };
}

/**
 * Makes a brand's field the workspace default: the template of its key takes its definition, and
 * the brand's own copy goes, so the brand inherits it like every other brand without one.
 */
export async function makeFieldTemplate(
  tx: ScopedTx,
  workspaceId: string,
  id: string,
): Promise<boolean> {
  const [row] = await tx.select(columns).from(customDimensions).where(eq(customDimensions.id, id));
  if (!row || row.brandId === null) return false;
  const field = parse(row);
  // The template takes the field as it is, on or off, so other brands see what this one did.
  const definition = {
    label: field.label,
    rules: field.rules,
    fallback: field.fallback,
    enabled: field.enabled,
  };
  await tx
    .insert(customDimensions)
    .values({ workspaceId, id: randomUUID(), brandId: null, key: field.key, ...definition })
    .onConflictDoUpdate({
      target: [customDimensions.workspaceId, customDimensions.brandId, customDimensions.key],
      set: { ...definition, updatedAt: sql`now()` },
    });
  await tx.delete(customDimensions).where(eq(customDimensions.id, id));
  await checkAfterChange(tx, null);
  return true;
}
