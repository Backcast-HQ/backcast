"use server";

// Picking a source's own fields (ADR 0044, Decisions 3, 10 and 11). Owners and admins only, with
// the role and the brand checked in the transaction that reads or changes anything; an operate-as session with `write` (ADR 0030) may
// read a catalog, pick and pause, but never removes a pick. The platform is reached on the server,
// through the connection's own login, as a sync reaches it: credentials never reach the browser.
import { providerKeyPart, type FieldPickFields } from "@backcast/core";
import { streamsToReset, type FieldEntry } from "@backcast/connectors-sdk";
import {
  getBrand,
  getConnectionSettings,
  listBrandConnections,
  listFieldPicks,
  removeFieldPick,
  saveFieldPick,
  setFieldPickPaused,
  type ConnectionSettings,
  type FieldPick,
  type ResetStreams,
  type ScopedTx,
} from "@backcast/db";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import {
  failureMessage,
  withConnection,
  type ProviderSetup,
} from "../../../../../../../lib/connect.ts";
import { connectDeps, logFailure } from "../../../../../../../lib/connect-server.ts";
import { providerName } from "../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../lib/connectors.ts";
import {
  mergeCatalogs,
  mismatch,
  planPick,
  type CatalogField,
  type PlannedPick,
} from "../../../../../../../lib/source-fields.ts";
import { pickReaders } from "../../../../../../../lib/source-fields-data.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import {
  inWorkspace,
  requireWorkspace,
  type WorkspaceContext,
} from "../../../../../../../lib/workspace.ts";
import { quoted, type ActionResult } from "../../../../../../../lib/action-result.ts";

export type SourceFieldActionResult = ActionResult;

/** A source's catalog, as the picker lists it. */
export interface SourceCatalogView {
  provider: string;
  name: string;
  /** Each connection of the source in reports, with why its catalog couldn't be read, if so. */
  connections: { id: string; name: string; error: string | null }[];
  fields: CatalogField[];
}

/** What saving a pick on one or more connections did. */
export interface SavePickResult extends ActionResult {
  /** How many connections it was saved on. */
  saved?: number;
  /** Connections it was refused on, each with the platform's or Backcast's reason. */
  refused?: { connection: string; reason: string }[];
}

export type CheckPickResult = { ok: true; overlaps: string[] } | { ok: false; reason: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE = "Only the workspace's owners and admins can pick fields.";
const BRAND_GONE = "This brand is gone or archived.";
const GONE = "That pick is gone. Reload the page.";
const NO_FIELDS = "This source offers its standard fields only.";

const Provider = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/);
const FieldIds = z.array(z.string().min(1).max(500)).min(1).max(4);
const PickDraft = z
  .object({
    provider: Provider,
    fieldIds: FieldIds,
    connectionIds: z.array(z.string().regex(UUID)).min(1).max(50),
  })
  .strict();
const CheckDraft = z
  .object({ provider: Provider, connectionId: z.string().regex(UUID), fieldIds: FieldIds })
  .strict();

type Who = { workspaceId: string; userId: string };

/**
 * Runs `fn` in the workspace with the role and the brand checked in its transaction.
 * A string is a refusal, in words.
 */
async function guarded<T>(
  slug: string,
  brandId: string,
  fn: (tx: ScopedTx, who: Who, ctx: WorkspaceContext) => Promise<T | string>,
): Promise<T | string> {
  if (typeof brandId !== "string" || !UUID.test(brandId)) return BRAND_GONE;
  const ctx = await requireWorkspace(slug);
  return inWorkspace(ctx, async (tx, role) => {
    if (!canAddBrands(role)) return ROLE;
    if (!(await getBrand(tx, brandId))) return BRAND_GONE;
    return fn(tx, { workspaceId: ctx.workspace.id, userId: ctx.user.id }, ctx);
  });
}

/** The source's setup, when its connector offers fields to pick. */
function fieldsSetup(provider: string): ProviderSetup | null {
  const setup = providerSetup(provider);
  return setup?.connector.fields ? setup : null;
}

/** The brand's live connections of the provider, as `withConnection` reaches them. */
async function connectionsOf(
  tx: ScopedTx,
  brandId: string,
  provider: string,
  only?: readonly string[],
): Promise<(ConnectionSettings & { name: string })[]> {
  const listed = (await listBrandConnections(tx, brandId)).filter(
    (c) => c.provider === provider && (only ? only.includes(c.id) : c.inReports),
  );
  const out: (ConnectionSettings & { name: string })[] = [];
  for (const c of listed) {
    const settings = await getConnectionSettings(tx, brandId, c.id);
    if (settings) out.push(settings);
  }
  return out;
}

/** A connection's catalog through its login; a failure in words, the details logged. */
async function readCatalog(
  ctx: WorkspaceContext,
  setup: ProviderSetup,
  connection: ConnectionSettings,
): Promise<{ entries: FieldEntry[] } | { error: string }> {
  try {
    const entries = await withConnection(connectDeps(ctx), setup, connection, (c) =>
      (setup.connector.fields as NonNullable<typeof setup.connector.fields>).catalog(c),
    );
    return { entries };
  } catch (error) {
    unstable_rethrow(error);
    logFailure("read the field catalog", setup.id, error);
    return { error: failureMessage(error, setup.name) };
  }
}

/** Runs the connector's `check` of a planned pick on a connection, through its login. */
async function checkOn(
  ctx: WorkspaceContext,
  setup: ProviderSetup,
  connection: ConnectionSettings,
  pick: PlannedPick,
): Promise<CheckPickResult> {
  try {
    const checked = await withConnection(connectDeps(ctx), setup, connection, (c) =>
      (setup.connector.fields as NonNullable<typeof setup.connector.fields>).check(c, {
        fields: pick.picked,
      }),
    );
    return checked.ok
      ? { ok: true, overlaps: checked.overlaps ?? [] }
      : { ok: false, reason: `${setup.name} said: ${checked.reason}` };
  } catch (error) {
    unstable_rethrow(error);
    logFailure("check a pick", setup.id, error);
    return { ok: false, reason: failureMessage(error, setup.name) };
  }
}

/**
 * A source's catalog for the picker: each of the brand's connections of it in reports read
 * through its own login, merged by the platform's ids, with what can't be offered and why.
 */
export const sourceCatalog = workspaceAction(
  (error: string): SourceCatalogView | { error: string } => ({ error }),
  async function sourceCatalog(
    slug: string,
    brandId: string,
    provider: string,
  ): Promise<SourceCatalogView | { error: string }> {
    if (!Provider.safeParse(provider).success) return { error: NO_FIELDS };
    const setup = fieldsSetup(provider);
    if (!setup) return { error: NO_FIELDS };
    let wctx: WorkspaceContext | null = null;
    const found = await guarded(slug, brandId, async (tx, _who, ctx) => {
      wctx = ctx;
      return connectionsOf(tx, brandId, provider);
    });
    if (typeof found === "string") return { error: found };
    if (found.length === 0 || !wctx) return { error: "The brand has no account of it in reports." };
    const ctx: WorkspaceContext = wctx;
    const read = await Promise.all(found.map((c) => readCatalog(ctx, setup, c)));
    // No account's catalog could be read: say why, once.
    const failed = read.flatMap((r) => ("error" in r ? [r.error] : []));
    if (failed.length === read.length && failed[0]) return { error: failed[0] };
    return {
      provider,
      name: providerName(provider),
      connections: found.map((c, i) => {
        const r = read[i];
        return { id: c.id, name: c.name, error: r && "error" in r ? r.error : null };
      }),
      fields: mergeCatalogs(
        provider,
        found.flatMap((c, i) => {
          const r = read[i];
          return r && "entries" in r ? [{ connectionId: c.id, entries: r.entries }] : [];
        }),
      ),
    };
  },
  { operateAs: "write" },
);

/**
 * Whether these fields can be picked together on a connection, before they're saved: the
 * catalog's word and the platform's `check`, with the metrics their values overlap for.
 */
export const checkPick = workspaceAction(
  (reason: string): CheckPickResult => ({ ok: false, reason }),
  async function checkPick(
    slug: string,
    brandId: string,
    draft: { provider: string; connectionId: string; fieldIds: string[] },
  ): Promise<CheckPickResult> {
    const parsed = CheckDraft.safeParse(draft);
    if (!parsed.success) return { ok: false, reason: NO_FIELDS };
    const { provider, connectionId, fieldIds } = parsed.data;
    const setup = fieldsSetup(provider);
    if (!setup) return { ok: false, reason: NO_FIELDS };
    let wctx: WorkspaceContext | null = null;
    const found = await guarded(slug, brandId, async (tx, _who, ctx) => {
      wctx = ctx;
      return connectionsOf(tx, brandId, provider, [connectionId]);
    });
    if (typeof found === "string") return { ok: false, reason: found };
    const [connection] = found;
    if (!connection || !wctx)
      return { ok: false, reason: "That account is gone. Reload the page." };
    const ctx: WorkspaceContext = wctx;
    const catalog = await readCatalog(ctx, setup, connection);
    if ("error" in catalog) return { ok: false, reason: catalog.error };
    const plan = planPick(setup.connector, provider, catalog.entries, fieldIds);
    if (!plan.ok) return plan;
    return checkOn(ctx, setup, connection, plan.pick);
  },
  { operateAs: "write" },
);

/**
 * Picks fields on one or more of the brand's connections of a source ("Pick on every account"):
 * each connection's catalog plans the pick, the platform checks it, and it's saved with its keys,
 * family metrics and overlaps, which resets only the connection's picked stream. A connection
 * whose platform refuses it, or whose field adds up differently from the source's other picks of
 * it, is refused with the reason; the others are saved.
 */
export const savePick = workspaceAction(
  (error: string): SavePickResult => ({ error }),
  async function savePick(
    slug: string,
    brandId: string,
    draft: { provider: string; fieldIds: string[]; connectionIds: string[] },
  ): Promise<SavePickResult> {
    const parsed = PickDraft.safeParse(draft);
    if (!parsed.success) return { error: "Pick one to four fields and an account." };
    const { provider, fieldIds, connectionIds } = parsed.data;
    const setup = fieldsSetup(provider);
    if (!setup) return { error: NO_FIELDS };
    let wctx: WorkspaceContext | null = null;
    const found = await guarded(slug, brandId, async (tx, _who, ctx) => {
      wctx = ctx;
      return {
        connections: await connectionsOf(tx, brandId, provider, connectionIds),
        picks: await listFieldPicks(tx, brandId),
      };
    });
    if (typeof found === "string") return { error: found };
    if (found.connections.length !== new Set(connectionIds).size || !wctx) {
      return { error: "An account is gone. Reload the page." };
    }
    const ctx: WorkspaceContext = wctx;
    const names = new Map(found.connections.map((c) => [c.id, c.name]));
    // What each field id is on the source's other picks, so one key adds up one way.
    const known = new Map<string, { field: FieldPickFields[number]; on: string }>();
    for (const p of found.picks) {
      if (!isOfProvider(p, provider)) continue;
      for (const f of p.fields) known.set(f.id, { field: f, on: p.connectionId });
    }
    const refused: { connection: string; reason: string }[] = [];
    const planned: { connection: ConnectionSettings; pick: PlannedPick; overlaps: string[] }[] = [];
    for (const connection of found.connections) {
      const refuse = (reason: string) => refused.push({ connection: connection.name, reason });
      const catalog = await readCatalog(ctx, setup, connection);
      if ("error" in catalog) {
        refuse(catalog.error);
        continue;
      }
      const plan = planPick(setup.connector, provider, catalog.entries, fieldIds);
      if (!plan.ok) {
        refuse(plan.reason);
        continue;
      }
      const differs = plan.pick.fields
        .map((f) => {
          const seen = known.get(f.id);
          return seen && seen.on !== connection.id
            ? mismatch(f, seen.field, names.get(seen.on) ?? "another account")
            : null;
        })
        .find((m) => m !== null);
      if (differs) {
        refuse(differs);
        continue;
      }
      const checked = await checkOn(ctx, setup, connection, plan.pick);
      if (!checked.ok) {
        refuse(checked.reason);
        continue;
      }
      for (const f of plan.pick.fields) {
        if (!known.has(f.id)) known.set(f.id, { field: f, on: connection.id });
      }
      planned.push({ connection, pick: plan.pick, overlaps: checked.overlaps });
    }
    if (planned.length > 0) {
      const written = await guarded(slug, brandId, async (tx, who) => {
        for (const { connection, pick, overlaps } of planned) {
          const before = found.picks.find(
            (p) => p.connectionId === connection.id && p.pickKey === pick.pickKey,
          );
          const saved = await saveFieldPick(
            tx,
            brandId,
            {
              connectionId: connection.id,
              pickKey: pick.pickKey,
              fields: pick.fields,
              overlaps,
              familyMetrics: pick.familyMetrics,
              // A pick saved again keeps the refresh its budget set.
              cadenceHours: before?.cadenceHours ?? null,
              pickedBy: who.userId,
            },
            { resetStreams: (b, a) => streamsToReset(setup.connector, b, a) },
          );
          if (!saved) return "An account is gone. Reload the page.";
        }
        return true;
      });
      if (typeof written === "string") return { error: written };
      revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
    }
    return {
      saved: planned.length,
      ...(refused.length > 0 ? { refused } : {}),
      ...(planned.length === 0 && refused[0] ? { error: refused[0].reason } : {}),
    };
  },
  { operateAs: "write" },
);

/** A stored pick's fields name its provider in their keys (Decision 8). */
function isOfProvider(pick: FieldPick, provider: string): boolean {
  return pick.fields.every(
    (f) => f.key.startsWith(`${providerKeyPart(provider)}.`) || f.key.endsWith(`@${provider}`),
  );
}

/** One of the brand's picks, by its connection and key, or null. */
async function ownPick(
  tx: ScopedTx,
  brandId: string,
  connectionId: unknown,
  pickKey: unknown,
): Promise<{ pick: FieldPick; picks: FieldPick[]; provider: string } | null> {
  if (typeof connectionId !== "string" || !UUID.test(connectionId)) return null;
  if (typeof pickKey !== "string") return null;
  const picks = await listFieldPicks(tx, brandId);
  const pick = picks.find((p) => p.connectionId === connectionId && p.pickKey === pickKey);
  const settings = pick ? await getConnectionSettings(tx, brandId, connectionId) : null;
  return pick && settings ? { pick, picks, provider: settings.provider } : null;
}

const resetFor = (provider: string): { resetStreams?: ResetStreams } => {
  const connector = providerSetup(provider)?.connector;
  return connector ? { resetStreams: (b, a) => streamsToReset(connector, b, a) } : {};
};

async function changePick(
  slug: string,
  brandId: string,
  fn: (tx: ScopedTx) => Promise<string | { done: string }>,
): Promise<SourceFieldActionResult> {
  const result = await guarded(slug, brandId, (tx) => fn(tx));
  if (typeof result === "string") return { error: result };
  const ctx = await requireWorkspace(slug);
  revalidatePath(`/w/${ctx.workspace.slug}/b/${brandId}`, "layout");
  return result;
}

/** A pick by its fields' labels, as its card names it. */
const pickName = (pick: FieldPick) => quoted(pick.fields.map((f) => f.label).join(" × "));

/**
 * Pauses a pick (it stops landing and keeps its rows, which still answer) or resumes it,
 * backfilling what it missed.
 */
export const pausePick = workspaceAction(
  asError,
  async function pausePick(
    slug: string,
    brandId: string,
    connectionId: string,
    pickKey: string,
    paused: boolean,
  ): Promise<SourceFieldActionResult> {
    if (typeof paused !== "boolean") return { error: GONE };
    return changePick(slug, brandId, async (tx) => {
      const own = await ownPick(tx, brandId, connectionId, pickKey);
      if (!own) return GONE;
      const done = await setFieldPickPaused(
        tx,
        brandId,
        own.pick.connectionId,
        own.pick.pickKey,
        paused,
        resetFor(own.provider),
      );
      return done ? { done: `${pickName(own.pick)} ${paused ? "paused" : "resumed"}.` } : GONE;
    });
  },
  { operateAs: "write" },
);

/**
 * Removes a pick and deletes its rows from the warehouse (raw keeps them for replay), only while
 * nothing reads it: a pick a report, target, field, lookup or custom metric reads can only
 * be paused (Decision 10). An operate-as session never removes one.
 */
export const removePick = workspaceAction(
  asError,
  async function removePick(
    slug: string,
    brandId: string,
    connectionId: string,
    pickKey: string,
  ): Promise<SourceFieldActionResult> {
    return changePick(slug, brandId, async (tx) => {
      const own = await ownPick(tx, brandId, connectionId, pickKey);
      if (!own) return GONE;
      const readers = await pickReaders(tx, brandId, own.pick, own.picks);
      if (readers) return `It can't be removed while ${readers} reads it. Pause it instead.`;
      const done = await removeFieldPick(
        tx,
        brandId,
        own.pick.connectionId,
        own.pick.pickKey,
        resetFor(own.provider),
      );
      return done ? { done: `${pickName(own.pick)} removed.` } : GONE;
    });
  },
);
