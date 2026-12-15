// Starters from a brand's sources (ADR 0042): Backcast never adds two sources together on its own,
// so a starter written with catalog metrics is rewritten, module by module, into what each metric
// is for this brand: its one source, a tile per source where it has several, or the team's blend
// where the team accepted one. Pure: the caller says what each metric becomes.
import { isDataModule, type DataModule, type Module } from "./definition.ts";
import type { StarterTab } from "./starters.ts";

/** What a starter's metrics are for one brand. */
export interface StarterSources {
  /**
   * The keys a catalog metric becomes, in order: its sourced key where the brand has one source of
   * it, one per source where it has several, a blend's key (`blend.<key>`) where the team accepted
   * the blend that stands for it, or none: a metric no source of the brand's answers, or one that
   * only a blend can (cost per lead), which the brand is offered instead.
   */
  keys: (metric: string) => readonly string[];
  /** A source's name, for a module of one source's metrics ("Meta Ads"). */
  name: (source: string) => string;
}

const MAX_ID = 40;

/** The most metrics a module of its kind and settings takes, as the definition allows. */
export function maxMetrics(m: DataModule): number {
  switch (m.type) {
    case "kpis":
      return 8;
    case "scorecard":
      return 1;
    case "chart":
      return m.breakdown && m.chart !== "bar" ? 1 : 4;
    case "table":
      return m.columns ? 1 : 12;
  }
}

/** The source a sourced key reads: `meta-ads` for `spend@meta-ads`; null for a blend. */
const sourceOf = (key: string): string | null => {
  const at = key.indexOf("@");
  return at > 0 ? key.slice(at + 1) : null;
};

const chunks = <T>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/** A module's own id with a suffix, kept to an id's length and grammar. */
const suffixed = (id: string, suffix: string) =>
  `${id.slice(0, MAX_ID - suffix.length - 1)}-${suffix}`.replace(/-+$/, "");

/**
 * The module over other metrics: every setting keyed by a metric follows it to its new keys, and
 * one that no longer fits (a sort by a metric it doesn't show, a combo's lines) is dropped.
 */
export function withMetrics(
  module: DataModule,
  metrics: string[],
  from: ReadonlyMap<string, string>,
  extra: Partial<Module> = {},
): DataModule {
  const byKey = <V>(record: Partial<Record<string, V>> | undefined) => {
    if (!record) return undefined;
    const out: Record<string, V> = {};
    for (const key of metrics) {
      const v = record[from.get(key) ?? key];
      if (v !== undefined) out[key] = v;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };
  const next = new Map<string, unknown>(Object.entries({ ...module, ...extra, metrics }));
  const set = (k: string, v: unknown) => {
    if (v === undefined) next.delete(k);
    else next.set(k, v);
  };
  set("directions", byKey(module.directions));
  if (module.type === "table") {
    const labels = module.labels;
    const own = byKey(labels);
    set("labels", labels?.label ? { ...own, label: labels.label } : own);
    set("number_style", byKey(module.number_style));
    set("decimals", byKey(module.decimals));
    if (module.sort && module.sort.by !== "label") {
      const by = metrics.find((k) => from.get(k) === module.sort?.by);
      set("sort", by ? { ...module.sort, by } : undefined);
    }
  }
  if (module.type === "chart") {
    set("lines", undefined);
    if (metrics.length < 2) set("stacked", undefined);
  }
  // Settings left undefined (a limit a donut no longer has) aren't kept at all.
  return Object.fromEntries([...next].filter(([, v]) => v !== undefined)) as DataModule;
}

/**
 * A data module rewritten for the brand's sources, as one module or several:
 * - over time, or by platform (where each source is already its own row), every key stays in one
 *   module, as many modules as it takes when they don't fit;
 * - a donut, pie or map of a metric with several sources becomes bars, a bar each, stacked;
 * - otherwise (key numbers, tables by campaign) the metrics with one key stay in the module, and
 *   those with a key per source move to a module per source, named for it: per-source tiles, and
 *   a campaigns table per source, so a totals row never adds two sources.
 * A module left with no metric is dropped. `together` keeps every key in the module, as over time:
 * the move to sources (ADR 0042) shows a saved module's sources side by side where they were.
 */
export function sourceModule(
  module: DataModule,
  sources: StarterSources,
  opts: { together?: boolean } = {},
): DataModule[] {
  const from = new Map<string, string>();
  const split: string[][] = module.metrics.map((metric) => {
    const keys = [...sources.keys(metric)];
    for (const k of keys) if (!from.has(k)) from.set(k, metric);
    return keys;
  });
  const all = [...new Set(split.flat())];
  if (all.length === 0) return [];
  const max = maxMetrics(module);
  const breakdown =
    module.type === "chart"
      ? module.breakdown
      : module.type === "table" && "breakdown" in module.rows
        ? module.rows.breakdown
        : undefined;
  const together =
    opts.together === true ||
    (module.type === "chart" && (!module.breakdown || module.breakdown === "platform")) ||
    breakdown === "platform";
  if (together || split.every((keys) => keys.length <= 1)) {
    // Shares of one metric across sources are a blend's to draw: as bars, a bar per source.
    const shares =
      module.type === "chart" && module.breakdown && module.chart !== "bar" && all.length > 1;
    const size = shares ? 4 : max;
    return chunks(all, size).map((metrics, i) =>
      withMetrics(module, metrics, from, {
        ...(i > 0 ? { id: suffixed(module.id, String(i + 1)) } : {}),
        ...(shares
          ? { chart: "bar", ...(metrics.length > 1 ? { stacked: true } : {}), limit: undefined }
          : {}),
      } as Partial<Module>),
    );
  }
  const own = [...new Set(split.filter((keys) => keys.length === 1).flat())];
  const bySource = new Map<string, string[]>();
  for (const keys of split) {
    if (keys.length <= 1) continue;
    for (const k of keys) {
      const source = sourceOf(k) ?? "";
      bySource.set(source, [...new Set([...(bySource.get(source) ?? []), k])]);
    }
  }
  const out: DataModule[] = chunks(own, max).map((metrics, i) =>
    withMetrics(module, metrics, from, i > 0 ? { id: suffixed(module.id, String(i + 1)) } : {}),
  );
  for (const [source, keys] of bySource) {
    const name = sources.name(source);
    chunks(keys, max).forEach((metrics, i) => {
      out.push(
        withMetrics(module, metrics, from, {
          id: suffixed(module.id, i > 0 ? `${source}-${i + 1}` : source),
          title: module.title ? `${module.title} · ${name}` : name,
        }),
      );
    });
  }
  return out;
}

/** A starter's tab for a brand's sources; with none given, the tab as written. */
export function sourceTab(tab: StarterTab, sources: StarterSources | undefined): StarterTab {
  if (!sources) return tab;
  const modules = tab.modules.flatMap((m): Module[] =>
    isDataModule(m) ? sourceModule(m, sources) : [m],
  );
  return { ...tab, modules };
}
