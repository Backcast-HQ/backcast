// A metric's name, unit and good direction, with its source, as every page, report and target names it.
import { getMetric, sourceLabel, type MetricDirection, type MetricUnit } from "./catalog.ts";
import { providerName } from "./provider-names.ts";
import { UUID } from "./query.ts";
import { parseSourcedKey } from "./sources.ts";

export interface MetricInfo {
  key: string;
  /** What people read: the metric's name, with its source when it names one ("Spend · Meta Ads"). */
  label: string;
  unit: MetricUnit;
  direction: MetricDirection;
  /** The metric's own name, without its source ("Spend"). */
  name: string;
  /** The one source a sourced key reads, by name ("Meta Ads"), ADR 0042. */
  source?: string | undefined;
}

/**
 * Names the query answers give for keys the catalog can't name: a team's custom metrics
 * (`meta.metrics`), picked fields, and sheets' columns, whose source is a sheet or file
 * (`meta.custom_metrics`).
 */
export type MetricNames = ReadonlyMap<string, MetricInfo>;

/** A key's own words: `custom.offline_leads` as "Offline leads", `metric.mer` as "Mer". */
function keyWords(key: string): string {
  const own = key.replace(/^(custom|metric|field)\./, "").replaceAll("_", " ");
  return own.charAt(0).toUpperCase() + own.slice(1);
}

/**
 * A metric's name, unit and good direction; a `custom.` metric is a plain number (ADR 0015). A
 * sourced key (ADR 0042) says its source after its name, "Spend · Meta Ads", and a custom metric is
 * named by the team's label, from `names`.
 */
export function metricInfo(
  key: string,
  directions?: Partial<Record<string, MetricDirection>> | undefined,
  names?: MetricNames | undefined,
): MetricInfo {
  const own = directions?.[key];
  const named = names?.get(key);
  if (named) return { ...named, direction: own ?? named.direction };
  const sourced = parseSourcedKey(key);
  if (sourced) {
    const base = metricInfo(sourced.metric);
    const source = UUID.test(sourced.source) ? "a sheet or file" : providerName(sourced.source);
    // What the metric is from a source that counts it its own way (ADR 0050): TikTok's video views
    // include paid plays.
    const counted = sourceLabel(sourced.metric, sourced.source);
    const name = counted ? `${base.name} (${counted})` : base.name;
    return {
      ...base,
      key,
      name,
      label: `${name} · ${source}`,
      source,
      direction: own ?? base.direction,
    };
  }
  const m = getMetric(key);
  if (m) {
    return { key, label: m.label, name: m.label, unit: m.unit, direction: own ?? m.direction };
  }
  const name = keyWords(key);
  return {
    key,
    label: name,
    name,
    unit: "count",
    direction: own ?? "neutral",
  };
}
