// The move to sources (ADR 0042, Migration): a one-off job per brand, run when the feature turns
// on, that rewrites each saved report's bare metric keys to what they read for the brand. A key
// that read one source becomes that source, and its number doesn't change. One that added several
// shows them side by side, and Backcast offers the blend that would add them back up, with the old
// total beside it; nothing is a blend until a person accepts it. Every change is recorded as made
// by Backcast. A Dashboard nobody edited is reset to the starter for the brand's sources instead,
// as the Overview would on its next visit. Runs inside one workspace, under RLS.
import {
  BLEND_KEY_PREFIX,
  blendParts,
  createLogger,
  sourcedMetricsEnabled,
  isBlendKey,
  type BlendDefinition,
  type BlendInput,
  type OfferPrevious,
  type TargetChangeDetail,
} from "@backcast/core";
import {
  getPublishedReport,
  getReport,
  listBlendOffers,
  listBlends,
  listBrandConnections,
  listBrands,
  listReports,
  offerBlend,
  recordSourceMigration,
  rewriteReport,
  listTargetChanges,
  recordTargetChange,
  sourceMigrationOf,
  tryLockSourceMigration,
  type ScopedTx,
  type TenantDatabase,
} from "@backcast/db";
import {
  acceptOfferedBlend,
  bareMetricsOf,
  declineOfferedBlend,
  migrateDefinition,
  type MetricResolver,
  type MigratedMetric,
} from "@backcast/reporting";
import {
  BLEND_TEMPLATES,
  bareKeyReads,
  brandSourcedKeys,
  checkBlend,
  customMetricSources,
  getMetric,
  isCustomMetricKey,
  isRate,
  isRevenueMetric,
  metricSources,
  parseSourcedKey,
  queryMetrics,
  type RevenueScope,
} from "@backcast/semantic";
import { linkProviders, listTargets, pointTargetsAt, type TargetSummary } from "@backcast/goals";
import { untouchedDashboard } from "./dashboard.ts";
import { addDays, todayIn } from "./overview.ts";

const log = createLogger({ fields: { service: "web", task: "source-migration" } });

/** The days an offer's old value covers: the Fields page's, the last 30 complete days. */
const PREVIOUS_DAYS = 30;

type Scope = RevenueScope;
type Wanted = { metric: string; scope: Scope };

/** A blend the job would offer in place of a metric that added several sources. */
interface OfferPlan {
  templateKey: string | null;
  blend: BlendInput;
}

const sorted = (def: BlendDefinition) =>
  JSON.stringify(
    def.kind === "sum"
      ? { kind: "sum", parts: [...def.parts].sort() }
      : def.kind === "calculated"
        ? def
        : {
            kind: "ratio",
            numerator: [...def.numerator].sort(),
            denominator: [...def.denominator].sort(),
            multiplier: def.multiplier,
          },
  );

/** A blend key from words: lowercase letters, numbers and underscores, starting with a letter. */
const blendKeyFor = (words: string) =>
  `${words}`
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .slice(0, 63) || "blend";

/** What the brand has, read once, for working out what every bare metric becomes. */
async function brandFacts(tx: ScopedTx, brandId: string) {
  const connections = await listBrandConnections(tx, brandId);
  const providers = new Set(connections.filter((c) => c.inReports).map((c) => c.provider));
  const blends = await listBlends(tx, brandId, { archived: true });
  const active = new Set(blends.filter((b) => b.archivedAt === null).map((b) => b.key));
  const byKey = new Map(blends.map((b) => [b.key, b.definition] as const));
  const custom = new Map((await customMetricSources(tx, brandId)).map((s) => [s.metric, s]));
  const reads = [...new Set(BLEND_TEMPLATES.flatMap((t) => t.reads))];
  const templateSources = await brandSourcedKeys(tx, brandId, reads);
  return { providers, active, byKey, custom, templateSources };
}
type Facts = Awaited<ReturnType<typeof brandFacts>>;

/**
 * What a bare metric reads for the brand, under a revenue scope: its keys in its place, and the
 * blend that would add them back up when it read several sources, if one can.
 */
function readsFor(facts: Facts, { metric, scope }: Wanted): MigratedMetric & { plan?: OfferPlan } {
  if (isCustomMetricKey(metric)) {
    const fed = facts.custom.get(metric)?.connections ?? [];
    const inReports = fed.filter((c) => c.inReports);
    const use = inReports.length > 0 ? inReports : fed;
    const keys = use.map((c) => `${metric}@${c.id}`);
    if (keys.length < 2) return { keys };
    const label = use[0]?.header ?? metric;
    const blend: BlendInput = {
      key: blendKeyFor(`custom_${metric.slice("custom.".length)}`),
      label,
      direction: "neutral",
      definition: { kind: "sum", parts: keys },
    };
    return { keys, plan: { templateKey: null, blend } };
  }
  const definition = getMetric(metric);
  if (!definition) return { keys: [] };
  const template =
    scope === "whole_store" ? BLEND_TEMPLATES.find((t) => t.standsFor === metric) : undefined;
  // A ready-made blend the team already accepted stands for the total it replaces (item 24).
  if (template && facts.active.has(template.blendKey)) {
    return { keys: [`${BLEND_KEY_PREFIX}${template.blendKey}`] };
  }
  const has = metricSources(metric) ?? [];
  const reads = bareKeyReads(metric, facts.providers, scope);
  if (reads.length === 0) {
    // No source of the brand's answers it now: kept only where one source alone ever could.
    const only = bareKeyReads(metric, new Set(has), scope);
    return { keys: only.length === 1 ? [`${metric}@${only[0]}`] : [] };
  }
  const same = reads.every((p) => has.includes(p));
  if (reads.length === 1 && same) return { keys: [`${metric}@${reads[0]}`] };
  const own = same ? reads.map((p) => `${metric}@${p}`) : [];

  let blend: BlendInput | null = null;
  const built = template?.build(facts.templateSources);
  if (template && built) {
    blend = {
      key: template.blendKey,
      label: template.label,
      direction: template.direction,
      definition: built,
    };
  } else if (!template) {
    const label =
      scope === "attributed" && isRevenueMetric(metric)
        ? `${definition.label}, platforms' own`
        : definition.label;
    const key = blendKeyFor(
      scope === "attributed" && isRevenueMetric(metric) ? `${metric}_attributed` : metric,
    );
    const direction = definition.direction;
    if (isRate(definition)) {
      if (!definition.pairedOn && !definition.pairedRows) {
        const side = (input: string) =>
          bareKeyReads(input, facts.providers, scope).map((p) => `${input}@${p}`);
        const [numerator, denominator] = [side(definition.numerator), side(definition.denominator)];
        if (numerator.length > 0 && denominator.length > 0) {
          const multiplier = definition.multiplier;
          blend = {
            key,
            label,
            direction,
            definition: { kind: "ratio", numerator, denominator, multiplier },
          };
        }
      }
    } else if (definition.additive && !definition.internal && same) {
      blend = { key, label, direction, definition: { kind: "sum", parts: own } };
    }
  }
  if (blend && checkBlend(blend.definition, { template: false }) !== null) blend = null;
  const keys = same ? own : blend ? blendParts(blend.definition).map((p) => p.key) : [];
  if (!blend) return { keys };
  // The brand already has a blend of that key: the same one stands in; another one isn't touched.
  const mine = facts.byKey.get(blend.key);
  if (mine) {
    return sorted(mine) === sorted(blend.definition)
      ? { keys: [`${BLEND_KEY_PREFIX}${blend.key}`] }
      : { keys: [...new Set(keys)] };
  }
  return { keys: [...new Set(keys)], plan: { templateKey: template?.key ?? null, blend } };
}

/** The old metric's value over the last 30 complete days, as Backcast used to add it up. */
async function previousValue(
  tx: ScopedTx,
  brand: { id: string; reportingTimeZone: string },
  wanted: Wanted,
  now: Date,
): Promise<OfferPrevious | undefined> {
  const to = addDays(todayIn(brand.reportingTimeZone, now), -1);
  const from = addDays(to, -(PREVIOUS_DAYS - 1));
  try {
    const result = await queryMetrics(tx, {
      brandId: brand.id,
      metrics: [wanted.metric],
      from,
      to,
      granularity: "total",
      revenueScope: wanted.scope,
      now,
    });
    const value = result.rows[0]?.values[wanted.metric] ?? null;
    return { from, to, value, currency: result.currency };
  } catch {
    return undefined;
  }
}

/**
 * Works out what each bare metric becomes for the brand, and makes the offers: one per blend,
 * through `offerBlend`, so a declined one stays declined and an accepted one stays. Returns the
 * resolver the report rewrite reads, and the offers open after.
 */
export async function planMetrics(
  tx: ScopedTx,
  brand: { workspaceId: string; id: string; reportingTimeZone: string },
  wanted: readonly Wanted[],
  now: Date,
  opts: { offer?: boolean } = {},
): Promise<Plan> {
  const facts = await brandFacts(tx, brand.id);
  const open = new Set<string>();
  const dropped = new Set<string>();
  // Without offers (a page view, item 12), only an offer already open is noted where it applies.
  const offering = opts.offer ?? true;
  if (!offering) {
    for (const o of await listBlendOffers(tx, brand.id, "open")) open.add(o.blend.key);
  }
  for (const w of wanted) {
    const read = readsFor(facts, w);
    if (read.keys.length === 0) dropped.add(w.metric);
    if (!read.plan || !offering) continue;
    const { templateKey, blend } = read.plan;
    if (open.has(blend.key)) continue;
    const previous = await previousValue(tx, brand, w, now);
    const status = await offerBlend(
      tx,
      {
        workspaceId: brand.workspaceId,
        brandId: brand.id,
        templateKey,
        origin: "migration",
        blend,
        replaces: { metric: w.metric, revenue_scope: w.scope },
        ...(previous ? { previous } : {}),
      },
      checkBlend,
    );
    if (status === "open") open.add(blend.key);
  }
  const resolve: MetricResolver = (metric, scope) => {
    const { keys, plan } = readsFor(facts, { metric, scope });
    return plan && open.has(plan.blend.key) ? { keys, offer: { blend: plan.blend.key } } : { keys };
  };
  return {
    resolve,
    providers: facts.providers,
    offers: [...open].sort(),
    dropped: [...dropped].sort(),
  };
}

/** What every bare metric becomes for a brand, with the offers the job made. */
export interface Plan {
  resolve: MetricResolver;
  /** The providers the brand has in reports. */
  providers: ReadonlySet<string>;
  offers: string[];
  dropped: string[];
}

/** Every bare metric the brand's reports read: drafts and published versions. */
async function wantedByReports(tx: ScopedTx, brandId: string): Promise<Wanted[]> {
  const seen = new Map<string, Wanted>();
  for (const r of await listReports(tx, brandId)) {
    const draft = await getReport(tx, brandId, r.id);
    const published = await getPublishedReport(tx, brandId, r.id);
    for (const def of [draft?.definition, published?.definition]) {
      for (const w of bareMetricsOf(def)) seen.set(`${w.scope} ${w.metric}`, w);
    }
  }
  return [...seen.values()];
}

/**
 * Moves one brand's saved reports to sources, as Backcast. Safe to run again: a report already on
 * sources has no bare key left, so nothing changes. A report that can't be rewritten (one this
 * release can't read) is left as it was, and logged.
 */
async function migrateBrandReports(
  tx: ScopedTx,
  brand: { id: string },
  plan: Plan,
): Promise<number> {
  const dashboard = await untouchedDashboard(tx, brand.id);
  let rewritten = 0;
  for (const r of await listReports(tx, brand.id)) {
    const rewrite =
      dashboard?.id === r.id
        ? () => dashboard.starter
        : (definition: unknown) => migrateDefinition(definition, plan.resolve);
    try {
      const done = await tx.transaction((inner) =>
        rewriteReport(inner, { brandId: brand.id, id: r.id, by: null, rewrite }),
      );
      if (done && (done.draft || done.published)) rewritten += 1;
    } catch (error) {
      log.warn("a report couldn't be moved to sources; it's left as it was", {
        reportId: r.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return rewritten;
}

/** A target on a bare key that reads the whole brand: the job works out what it reads now. */
const readsBrand = (t: TargetSummary) =>
  !isBlendKey(t.metricKey) &&
  !parseSourcedKey(t.metricKey) &&
  t.engagementId !== null &&
  t.reads !== "efforts";

/** The source each key reads (after `@`), or the blend's key. */
const sourcesOf = (keys: readonly string[]) => [
  ...new Set(keys.map((k) => parseSourcedKey(k)?.source ?? k)),
];

/**
 * Moves one brand's targets on bare keys to sources, as Backcast, each change in the target's
 * log (ADR 0042, Migration). One that read one source is rewritten to it; one that added several
 * stays, unmeasured (`source_required`) until the team accepts the blend offered for it, which
 * then points it at the blend, or sets one on a source. A target on an effort, or on an
 * engagement's efforts, reads the efforts' links: one platform is rewritten to it, several are
 * the effort's own blend (settled answer 4) and keep their key. Returns how many it rewrote and
 * left waiting.
 */
async function migrateBrandTargets(
  tx: ScopedTx,
  brandId: string,
  targets: readonly TargetSummary[],
  plan: Plan,
): Promise<{ targets: number; waiting: number }> {
  let rewritten = 0;
  let waiting = 0;
  // A note already the target's latest isn't written again, so a second run adds nothing.
  const logs = await listTargetChanges(tx, brandId);
  const note = async (targetId: string, detail: TargetChangeDetail) => {
    const last = logs.get(targetId)?.at(-1)?.detail;
    if (JSON.stringify(last) === JSON.stringify(detail)) return;
    await recordTargetChange(tx, { targetId, detail, by: null });
  };
  for (const t of targets) {
    if (isBlendKey(t.metricKey) || parseSourcedKey(t.metricKey)) continue;
    const metric = t.metricKey;
    const scope: Scope = t.revenueScope ?? "whole_store";
    const point = async (key: string) => {
      const moved = await pointTargetsAt(tx, brandId, [t.id], key, null);
      rewritten += moved.length;
    };
    if (readsBrand(t)) {
      const { keys, offer } = plan.resolve(metric, scope);
      // A blend stands in only for the whole store's net sales, as the templates read them.
      const gross = t.revenueBasis === "gross" && keys.some(isBlendKey);
      if (keys.length === 1 && !offer && !gross) {
        await point(keys[0] as string);
      } else if (keys.length > 1 || offer) {
        waiting += 1;
        const sources = sourcesOf(keys);
        await note(t.id, { action: "waiting", metric, sources, offer: offer?.blend ?? null });
      }
      continue;
    }
    if (isCustomMetricKey(metric)) continue;
    const of =
      t.effortId !== null ? { effortId: t.effortId } : { engagementId: t.engagementId ?? "" };
    const links = new Set(await linkProviders(tx, brandId, of));
    const reads = bareKeyReads(metric, links, scope);
    const has = metricSources(metric) ?? [];
    if (reads.length === 1 && has.includes(reads[0] as string)) {
      await point(`${metric}@${reads[0]}`);
    } else if (reads.length > 1) {
      await note(t.id, { action: "effort", metric, sources: reads });
    }
  }
  return { targets: rewritten, waiting };
}

/**
 * Moves one brand to sources and records it, unless another process holds it or it's done. True
 * when this call did it.
 */
export async function migrateBrand(
  tx: ScopedTx,
  brand: { workspaceId: string; id: string; reportingTimeZone: string },
  now: Date,
): Promise<boolean> {
  if (!(await tryLockSourceMigration(tx, brand.id))) return false;
  if (await sourceMigrationOf(tx, brand.id)) return false;
  const today = todayIn(brand.reportingTimeZone, now);
  const targets = await listTargets(tx, brand.id, { reader: "internal", day: today });
  const wanted = new Map<string, Wanted>();
  for (const w of await wantedByReports(tx, brand.id)) wanted.set(`${w.scope} ${w.metric}`, w);
  for (const t of targets.filter(readsBrand)) {
    const w = { metric: t.metricKey, scope: t.revenueScope ?? "whole_store" } as const;
    wanted.set(`${w.scope} ${w.metric}`, w);
  }
  const plan = await planMetrics(tx, brand, [...wanted.values()], now);
  const reports = await migrateBrandReports(tx, brand, plan);
  const moved = await migrateBrandTargets(tx, brand.id, targets, plan);
  return recordSourceMigration(tx, brand.id, {
    reports,
    ...moved,
    offers: plan.offers,
    dropped: plan.dropped,
  });
}

/**
 * Moves every brand not yet moved, one transaction per brand, when sourced metrics are on. Run once
 * as the app starts; a brand that fails is logged and tried again on the next start.
 */
export async function migrateAllBrands(deps: {
  tenant: TenantDatabase;
  workspaceIds: () => Promise<string[]>;
  now?: () => Date;
}): Promise<number> {
  if (!sourcedMetricsEnabled()) return 0;
  let moved = 0;
  for (const workspaceId of await deps.workspaceIds()) {
    const brands = await deps.tenant.withWorkspace(workspaceId, (tx) => listBrands(tx));
    for (const b of brands) {
      const brand = { workspaceId, id: b.id, reportingTimeZone: b.reportingTimeZone };
      try {
        const now = deps.now?.() ?? new Date();
        if (await deps.tenant.withWorkspace(workspaceId, (tx) => migrateBrand(tx, brand, now))) {
          moved += 1;
        }
      } catch (error) {
        log.error("a brand couldn't be moved to sources; it's tried again on the next start", {
          workspaceId,
          brandId: b.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  return moved;
}

/**
 * Settles a blend offered in place of a metric in the brand's reports, once a member decided:
 * accepted, the blend takes the metric's place in every module it was offered in; declined, the
 * parts stay side by side and the notice goes. Each report's published version changes at once,
 * and its draft apart from it, as the member's change.
 */
export async function settleOfferedBlend(
  tx: ScopedTx,
  brandId: string,
  blendKey: string,
  decision: "accepted" | "declined",
  userId: string,
): Promise<number> {
  const rewrite = (definition: unknown) =>
    decision === "accepted"
      ? acceptOfferedBlend(definition, blendKey)
      : declineOfferedBlend(definition, blendKey);
  let changed = 0;
  for (const r of await listReports(tx, brandId)) {
    const done = await rewriteReport(tx, { brandId, id: r.id, by: userId, rewrite });
    if (done && (done.draft || done.published)) changed += 1;
  }
  return changed;
}

type BrandRef = { workspaceId: string; id: string; reportingTimeZone: string };

/**
 * Moves one report to sources, as Backcast, after a change brought bare keys back into it (ADR
 * 0042, Amended at build item 59): a report made from a saved or host template, an older version
 * restored, or a host template's new version used. The same rewrite the job makes, with its
 * offers, recorded as Backcast's after the member's own. Only the draft: what readers see changes
 * when someone publishes, as after any restore. False when sourced metrics are off, or nothing in
 * the draft is bare.
 */
export async function moveReportToSources(
  tx: ScopedTx,
  brand: BrandRef,
  reportId: string,
  now: Date,
): Promise<boolean> {
  if (!sourcedMetricsEnabled()) return false;
  const wanted = new Map<string, Wanted>();
  const draft = await getReport(tx, brand.id, reportId);
  for (const w of bareMetricsOf(draft?.definition)) wanted.set(`${w.scope} ${w.metric}`, w);
  if (wanted.size === 0) return false;
  const plan = await planMetrics(tx, brand, [...wanted.values()], now);
  const done = await rewriteReport(tx, {
    brandId: brand.id,
    id: reportId,
    by: null,
    rewrite: (definition) => migrateDefinition(definition, plan.resolve),
    draftOnly: true,
  });
  return done !== null && done.draft;
}

/**
 * Definitions as they'd read for the brand once moved to sources, for the builder to add from (a
 * template's tab, a host template's new version to review). Read only: a page view makes no offer
 * (item 12), so an offer is noted only where one is already open. Each definition comes back as it
 * was when sourced metrics are off or it has no bare key.
 */
export async function sourcedDefinitions(
  tx: ScopedTx,
  brand: BrandRef,
  definitions: readonly unknown[],
  now: Date,
): Promise<unknown[]> {
  if (!sourcedMetricsEnabled()) return [...definitions];
  const wanted = new Map<string, Wanted>();
  for (const def of definitions) {
    for (const w of bareMetricsOf(def)) wanted.set(`${w.scope} ${w.metric}`, w);
  }
  if (wanted.size === 0) return [...definitions];
  const plan = await planMetrics(tx, brand, [...wanted.values()], now, { offer: false });
  return definitions.map((def) => migrateDefinition(def, plan.resolve) ?? def);
}
