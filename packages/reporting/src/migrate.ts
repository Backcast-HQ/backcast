// The move to sources for saved reports (ADR 0042, Migration): a module's bare metric keys become
// what each read for the brand, in place: its one source, or where it added several, the parts
// side by side with the blend Backcast offers in its place (`offered_blends`), until the team
// accepts it (the blend goes where the metric was) or declines it (the parts stay). Pure: the
// caller says what each metric becomes. Modules already naming their sources are left alone.
import {
  isDataModule,
  Module,
  namesSource,
  type DataModule,
  type OfferedBlend,
} from "./definition.ts";
import { maxMetrics, sourceModule, withMetrics } from "./sources.ts";

/** What a bare metric becomes for a brand, under the revenue scope its module read it with. */
export interface MigratedMetric {
  /** The keys shown in its place: one source, several side by side, or a blend. None: dropped. */
  keys: readonly string[];
  /** The blend offered in its place, when it added several sources and Backcast offers one. */
  offer?: { blend: string };
}

export type MetricResolver = (
  metric: string,
  scope: "whole_store" | "attributed",
) => MigratedMetric;

interface RawDefinition {
  tabs?: { modules?: unknown[] }[];
}

const tabsOf = (definition: unknown): { modules?: unknown[] }[] => {
  const tabs = (definition as RawDefinition | null)?.tabs;
  return Array.isArray(tabs) ? tabs : [];
};

/** The bare metrics a module reads, with the revenue scope it reads them under. */
function bareMetrics(
  raw: unknown,
): { module: DataModule; scope: "whole_store" | "attributed" } | null {
  const parsed = Module.safeParse(raw);
  if (!parsed.success || !isDataModule(parsed.data)) return null;
  const module = parsed.data;
  if (module.metrics.every(namesSource)) return null;
  return { module, scope: module.revenue_scope ?? "whole_store" };
}

/**
 * Every bare metric a definition's modules read, with the scope of each, so the caller can work out
 * (and offer) what each becomes before rewriting.
 */
export function bareMetricsOf(
  definition: unknown,
): { metric: string; scope: "whole_store" | "attributed" }[] {
  const seen = new Map<string, { metric: string; scope: "whole_store" | "attributed" }>();
  for (const tab of tabsOf(definition)) {
    for (const raw of tab.modules ?? []) {
      const found = bareMetrics(raw);
      if (!found) continue;
      for (const metric of found.module.metrics) {
        seen.set(`${found.scope} ${metric}`, { metric, scope: found.scope });
      }
    }
  }
  return [...seen.values()];
}

/**
 * The definition with every module of bare keys rewritten by `resolve`, keeping its other modules
 * as stored (one this release can't read included). Each such module keeps its keys together, as
 * many modules as they take, loses its revenue scope (the source says whose revenue it is), and
 * notes the blend offered for each metric that added several sources. A module left with nothing
 * is dropped. Returns null when nothing changes.
 */
export function migrateDefinition(definition: unknown, resolve: MetricResolver): unknown {
  let changed = false;
  const tabs = tabsOf(definition).map((tab) => {
    const modules = (tab.modules ?? []).flatMap((raw): unknown[] => {
      const found = bareMetrics(raw);
      if (!found) return [raw];
      changed = true;
      const { module, scope } = found;
      const resolved = new Map(module.metrics.map((m) => [m, resolve(m, scope)] as const));
      // A key one metric reads directly is never a part to take away when a blend is accepted.
      const direct = new Set([...resolved.values()].filter((r) => !r.offer).flatMap((r) => r.keys));
      const sources = { keys: (m: string) => resolved.get(m)?.keys ?? [], name: (s: string) => s };
      return sourceModule(module, sources, { together: true }).map((m) => {
        const { revenue_scope: _scope, ...rest } = m;
        const offered: OfferedBlend[] = [];
        for (const [metric, r] of resolved) {
          if (!r.offer) continue;
          const parts = r.keys.filter((k) => m.metrics.includes(k) && !direct.has(k));
          if (parts.length === 0 && !r.keys.some((k) => m.metrics.includes(k))) continue;
          offered.push({ blend: r.offer.blend, metric, parts, module: module.id });
        }
        return offered.length > 0 ? { ...rest, offered_blends: offered } : rest;
      });
    });
    return { ...tab, modules };
  });
  return changed ? { ...(definition as object), tabs } : null;
}

/** Rewrites each data module of a definition; null when none changes. */
function eachModule(
  definition: unknown,
  rewrite: (module: DataModule, placed: Set<string>) => DataModule[] | null,
): unknown {
  let changed = false;
  const tabs = tabsOf(definition).map((tab) => {
    const placed = new Set<string>();
    const modules = (tab.modules ?? []).flatMap((raw): unknown[] => {
      const parsed = Module.safeParse(raw);
      if (!parsed.success || !isDataModule(parsed.data)) return [raw];
      const out = rewrite(parsed.data, placed);
      if (!out) return [raw];
      changed = true;
      return out;
    });
    return { ...tab, modules };
  });
  return changed ? { ...(definition as object), tabs } : null;
}

const without = (module: DataModule, blend: string): OfferedBlend[] =>
  (module.offered_blends ?? []).filter((o) => o.blend !== blend);

/**
 * The definition once the team accepted the blend `blend` (its key, without `blend.`): in every
 * module it was offered in, the blend takes the place of the metric it replaces (once per module
 * it was offered in, where the first of its parts was), and its parts go unless another metric
 * still shows them. A module left with nothing is dropped. Null when it was offered nowhere.
 */
export function acceptOfferedBlend(definition: unknown, blend: string): unknown {
  const key = `blend.${blend}`;
  return eachModule(definition, (module, placed) => {
    const mine = (module.offered_blends ?? []).filter((o) => o.blend === blend);
    if (mine.length === 0) return null;
    const rest = without(module, blend);
    const kept = new Set(rest.flatMap((o) => o.parts));
    const gone = new Set(mine.flatMap((o) => o.parts).filter((k) => !kept.has(k)));
    const metrics = module.metrics.filter((k) => !gone.has(k));
    const origin = mine[0]?.module ?? module.id;
    let extra: DataModule[] = [];
    if (!placed.has(origin) && !metrics.includes(key)) {
      placed.add(origin);
      // Where the first of its parts was shown, else last.
      const parts = new Set(mine.flatMap((o) => o.parts));
      const at = module.metrics.findIndex((k) => parts.has(k));
      const before =
        at < 0 ? metrics.length : module.metrics.slice(0, at).filter((k) => !gone.has(k)).length;
      if (metrics.length < maxMetrics(module)) metrics.splice(before, 0, key);
      else
        extra = [
          {
            ...withMetrics(module, [key], new Map()),
            id: suffix(module.id, blend.replaceAll("_", "-")),
          },
        ];
    }
    const out = metrics.length > 0 ? [settle(module, metrics, rest)] : [];
    return [...out, ...extra.map((m) => settle(m, m.metrics, []))];
  });
}

/** The definition once the team declined the blend: its parts stay, without the offer. */
export function declineOfferedBlend(definition: unknown, blend: string): unknown {
  return eachModule(definition, (module) =>
    (module.offered_blends ?? []).some((o) => o.blend === blend)
      ? [settle(module, module.metrics, without(module, blend))]
      : null,
  );
}

/** The module over these metrics, with only the offers still open in it. */
function settle(module: DataModule, metrics: string[], offered: OfferedBlend[]): DataModule {
  const next = withMetrics(module, metrics, new Map(metrics.map((k) => [k, k])));
  const { offered_blends: _offered, ...rest } = next;
  return (offered.length > 0 ? { ...rest, offered_blends: offered } : rest) as DataModule;
}

/** A module id with a blend's key after it, kept to an id's length and grammar. */
const suffix = (id: string, tail: string) =>
  `${id.slice(0, 20)}-${tail}`.slice(0, 40).replace(/-+$/, "");
