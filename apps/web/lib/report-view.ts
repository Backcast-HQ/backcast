// What a saved report's modules show, worked out from query answers (ADR 0019). Pure, so each rule
// is unit tested: labels for metrics and dimension values, rows sorted and cut for tables and bar
// charts, and text split into paragraphs. Numbers stay exact decimal strings until they're drawn.
import {
  BUILT_IN_DIMENSIONS,
  isBlendKey,
  isCustomMetricQueryKey,
  PickedMetricKey,
  type BuiltInDimension,
  type QueryResponse,
  type QueryRow,
} from "@backcast/core";
import {
  comboLines,
  isDataModule,
  type DataModule,
  type ColumnModule,
  type Module,
  type OfferedBlend,
  MAX_DONUT_SLICES,
  type ChartModule,
  type DayRange,
  type Direction,
  type TableModule,
} from "@backcast/reporting";
import { blendParts } from "@backcast/core/blends";
import {
  getMetric,
  isSourcedKey,
  parseSourcedKey,
  pickedMetricUnit,
  type MetricDirection,
} from "@backcast/semantic";
import { formatValue, type FormatOptions, type ValueUnit } from "@backcast/ui";
import { blendUnit } from "./blends.ts";
import { providerName } from "./connections.ts";
import { stepsCrossSources } from "./funnel-sources.ts";
import { inSentence } from "./labels.ts";
import type { TabRun } from "./report-run.ts";

export interface MetricInfo {
  key: string;
  /** What people read: the metric's name, with its source when it names one ("Spend · Meta Ads"). */
  label: string;
  unit: ValueUnit;
  direction: MetricDirection;
  /** The metric's own name, without its source ("Spend"). */
  name: string;
  /** The one source a sourced key reads, by name ("Meta Ads"), ADR 0042. */
  source?: string | undefined;
  /** A team's blend of sources (ADR 0042): wherever it's shown, it carries the blend mark. */
  blend?: boolean | undefined;
}

/**
 * Names the query answers give for keys the catalog can't name: a team's blends (`meta.blends`)
 * and sourced custom metrics, whose source is a sheet or file (`meta.custom_metrics`).
 */
export type MetricNames = ReadonlyMap<string, MetricInfo>;

/** The catalog metric a key reads: `spend` for `spend@meta-ads`. */
const baseKey = (key: string) => parseSourcedKey(key)?.metric ?? key;

/**
 * Whether a metric's value is approximate: the platform estimates what it's out of (ADR 0035).
 * Shown with "≈" and this note.
 */
export function isApproximate(key: string): boolean {
  const m = getMetric(baseKey(key));
  return m !== undefined && m.aggregation === "ratio" && m.approximate === true;
}
export const APPROXIMATE_NOTE =
  "Approximate: Google estimates the impressions the ads were eligible for, so this share is an estimate too.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a key is a field a connection picked (ADR 0044): `field.<name>@<source>`. */
const isPickedMetricKey = (key: string) => PickedMetricKey.safeParse(key).success;

/** A key's own words: `custom.offline_leads` as "Offline leads", `blend.mer` as "Mer". */
function keyWords(key: string): string {
  const own = key.replace(/^(custom|blend|metric|field)\./, "").replaceAll("_", " ");
  return own.charAt(0).toUpperCase() + own.slice(1);
}

/**
 * A metric's name, unit and good direction; a `custom.` metric is a plain number (ADR 0015). A
 * sourced key (ADR 0042) says its source after its name, "Spend · Meta Ads", and a blend is named
 * by the team's label, from `names`.
 */
export function metricInfo(
  key: string,
  directions?: Partial<Record<string, Direction>> | undefined,
  names?: MetricNames | undefined,
): MetricInfo {
  const own = directions?.[key];
  const named = names?.get(key);
  if (named) return { ...named, direction: own ?? named.direction };
  const sourced = parseSourcedKey(key);
  if (sourced) {
    const base = metricInfo(sourced.metric);
    const source = UUID.test(sourced.source) ? "a sheet or file" : providerName(sourced.source);
    return {
      ...base,
      key,
      label: `${base.name} · ${source}`,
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
    ...(isBlendKey(key) ? { blend: true } : {}),
  };
}

/**
 * What a module says where the move to sources (ADR 0042, Migration) put a metric's sources side
 * by side, until the team decides on the blend Backcast offered: "This was Google Ads and Meta Ads
 * spend added together. …". A rate divided one source by another, so it says that instead.
 */
export function offeredBlendText(
  offered: Pick<OfferedBlend, "metric" | "parts">,
  names?: MetricNames,
  locale?: string,
): string {
  const metric = getMetric(offered.metric);
  const label = inSentence(metric?.label ?? keyWords(offered.metric));
  const sources = [
    ...new Set(offered.parts.flatMap((k) => metricInfo(k, undefined, names).source ?? [])),
  ];
  if (metric?.aggregation === "ratio" || sources.length < 2) {
    return `This was ${label}, one source's numbers divided by another's. Backcast doesn't combine sources on its own, so it shows what it was made of. Accept the blend on the Fields page to keep it.`;
  }
  const list = new Intl.ListFormat(locale ?? "en-US", { type: "conjunction" }).format(sources);
  return `This was ${list} ${label} added together. Backcast doesn't add sources on its own. Accept the blend on the Fields page to keep the total.`;
}

/**
 * The names a module's answers give: each blend asked for by its label and direction, in the unit
 * its parts make, and each sourced custom metric by its column's header and its sheet's name.
 */
export function metricNames(responses: readonly QueryResponse[]): Map<string, MetricInfo> {
  const out = new Map<string, MetricInfo>();
  for (const r of responses) {
    for (const b of r.meta.blends ?? []) {
      out.set(b.key, {
        key: b.key,
        label: b.label,
        name: b.label,
        unit: blendUnit(b.definition, (k) => metricInfo(k).unit, b.unit),
        direction: b.direction,
        blend: true,
      });
    }
    // A team's custom metrics (ADR 0044): its label, unit and direction, and its one source, or
    // its own name alone when it reads several (ADR 0045).
    for (const m of r.meta.metrics ?? []) {
      const source =
        m.source === null
          ? undefined
          : UUID.test(m.source)
            ? "a sheet or file"
            : providerName(m.source);
      out.set(m.key, {
        key: m.key,
        label: source === undefined ? m.label : `${m.label} · ${source}`,
        name: m.label,
        ...(source === undefined ? {} : { source }),
        unit: m.unit,
        direction: m.direction,
      });
    }
    // A field a connection picked (ADR 0044): its platform's label and type, and its one source.
    for (const p of r.meta.picked_fields ?? []) {
      if (out.has(p.metric)) continue;
      const source = providerName(parseSourcedKey(p.metric)?.source ?? "");
      out.set(p.metric, {
        key: p.metric,
        label: `${p.label} · ${source}`,
        name: p.label,
        source,
        unit: pickedMetricUnit(p.type),
        direction: "neutral",
      });
    }
    for (const c of r.meta.custom_metrics ?? []) {
      const one = c.connections[0];
      if (!isSourcedKey(c.metric) || !one) continue;
      out.set(c.metric, {
        key: c.metric,
        label: `${one.header} · ${one.name}`,
        name: one.header,
        source: one.name,
        unit: "count",
        direction: "neutral",
      });
    }
  }
  return out;
}

/** A metric's column name in a file: its source in brackets, "Spend (Meta Ads)" (ADR 0042). */
export function fileLabel(m: MetricInfo): string {
  if (m.blend) return `${m.label} (blend)`;
  return m.source ? `${m.name} (${m.source})` : m.label;
}

/** A blend's parts by key, in its definition's order, from the answer that read it. */
export function blendPartsOf(response: QueryResponse, key: string): string[] {
  const def = response.meta.blends?.find((b) => b.key === key)?.definition;
  return def ? [...new Set(blendParts(def).map((p) => p.key))] : [];
}

const BUILT_IN_LABELS: Readonly<Record<BuiltInDimension, string>> = {
  platform: "Platform",
  campaign_name: "Campaign",
  // Named for GA4, so they never read the same as a brand's own channel or source field.
  "web.channel_group": "GA4 channel",
  "web.source": "GA4 source",
  "web.medium": "GA4 medium",
  "web.campaign": "GA4 campaign",
  "web.device": "Device",
  "web.new_vs_returning": "New or returning",
  "web.landing_page": "Landing page",
  "web.page": "Page",
  "web.event_name": "Event",
  "web.item_name": "Item",
  "web.item_brand": "Item brand",
  "web.item_category": "Item category",
  "search.query": "Search query",
  "search.device": "Search device",
  "geo.country": "Country",
  "geo.region": "State or region",
  "product.title": "Product",
  "product.variant": "Product variant",
  "product.vendor": "Vendor",
  "product.type": "Product type",
  "product.sku": "SKU",
  "order.customer_type": "Customer type",
  "order.sales_channel": "Sales channel",
  "order.discount_code": "Discount code",
  "order.landing_page": "Landing page",
  "order.referring_site": "Referring site",
  "order.visit_source": "Visit source",
  "order.utm_source": "UTM source",
  "order.utm_medium": "UTM medium",
  "order.utm_campaign": "UTM campaign",
  "order.utm_content": "UTM content",
  "order.utm_term": "UTM term",
  "customer.cohort": "Customer cohort",
  // Below the campaign on the ad platforms (ADR 0035).
  "ad.ad_group": "Ad group",
  "ad.ad": "Ad",
  "ad.ad_type": "Ad format",
  "ad.landing_page": "Landing page",
  "ad.device": "Device",
  "ad.keyword": "Keyword",
  "ad.match_type": "Match type",
  "ad.search_term": "Search term",
  "ad.campaign_group": "Campaign group",
  "social.traffic_source": "Traffic source",
  "social.content_type": "Content type",
  // The ids beside the names (ADR 0043), for lookups to name.
  campaign_id: "Campaign ID",
  "email.campaign": "Email campaign",
  "email.campaign_id": "Email campaign ID",
  "email.flow": "Email flow",
  "email.flow_id": "Email flow ID",
  "product.id": "Product ID",
};

/** Whether a key is a built-in dimension rather than one of the brand's custom ones. */
export function isBuiltInDimension(key: string): key is BuiltInDimension {
  return Object.hasOwn(BUILT_IN_LABELS, key);
}

/** The built-in breakdowns a report module offers, in this order, before custom dimensions. */
export const BUILT_IN_BREAKDOWNS: readonly BuiltInDimension[] = BUILT_IN_DIMENSIONS;

/** A dimension's name for people: the built-ins by name, a custom dimension by its own name. */
export function dimensionLabel(key: string, names?: ReadonlyMap<string, string>): string {
  return (isBuiltInDimension(key) ? BUILT_IN_LABELS[key] : undefined) ?? names?.get(key) ?? key;
}

/** A Shopify order's customer type (ADR 0034), as Shopify's own reports name it. */
const CUSTOMER_TYPES: Readonly<Record<string, string>> = {
  new: "New",
  returning: "Returning",
};

/** Search Console's devices, as it names them in its own reports. */
const DEVICES: Readonly<Record<string, string>> = {
  DESKTOP: "Desktop",
  MOBILE: "Mobile",
  TABLET: "Tablet",
};
/** The ad platforms' devices (ADR 0035), Google's names, Meta's mapped into them. */
const AD_DEVICES: Readonly<Record<string, string>> = {
  ...DEVICES,
  CONNECTED_TV: "Connected TV",
  OTHER: "Other",
};

/** YouTube's traffic sources (stored lowercased), as YouTube Studio names them. */
const TRAFFIC_SOURCES: Readonly<Record<string, string>> = {
  yt_search: "YouTube search",
  related_video: "Suggested videos",
  subscriber: "Browse features",
  shorts: "Shorts feed",
  ext_url: "External",
  no_link_other: "Direct or unknown",
  no_link_embedded: "Embedded players",
  yt_channel: "Channel pages",
  yt_other_page: "Other YouTube features",
  yt_playlist_page: "Playlist pages",
  playlist: "Playlists",
  notification: "Notifications",
  end_screen: "End screens",
  advertising: "YouTube advertising",
  hashtags: "Hashtag pages",
  live_redirect: "Live redirects",
  sound_page: "Sound pages",
  video_remixes: "Remixed videos",
  campaign_card: "Campaign cards",
  annotation: "Cards and annotations",
  product_page: "Product pages",
  promoted: "Promotions",
};
/** A video's content type, as YouTube Studio names it. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  video: "Videos",
  short: "Shorts",
  live: "Live",
  story: "Stories",
  unspecified: "Unspecified",
};

/**
 * A code the platforms store in capitals (`RESPONSIVE_SEARCH_AD`, `NEAR_PHRASE`) as words
 * ("Responsive search ad"), with Performance Max named as Google names it.
 */
function codeWords(code: string): string {
  if (code === "PERFORMANCE_MAX") return "Performance Max";
  if (!/^[A-Z][A-Z0-9_]*$/.test(code)) return code;
  const words = code.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A dimension's name inside a sentence ("Sessions by GA4 channel"): lowercased, except a leading
 * acronym such as GA4.
 */
export function dimensionPhrase(key: string, names?: ReadonlyMap<string, string>): string {
  return inSentence(dimensionLabel(key, names));
}

const countries = new Intl.DisplayNames(["en-US"], { type: "region", fallback: "code" });

/** An ISO 3166-1 alpha-2 code's English name ("US": "United States"); the code if unknown. */
export function countryName(code: string): string {
  try {
    return countries.of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * A dimension's value for people: a platform, device or country by name, and null as "(not set)".
 */
export function valueLabel(dimension: string, value: string | null): string {
  if (value === null) return "(not set)";
  if (dimension === "platform") return providerName(value);
  if (dimension === "search.device") return DEVICES[value] ?? value;
  if (dimension === "geo.country") return countryName(value);
  if (dimension === "order.customer_type") return CUSTOMER_TYPES[value] ?? value;
  if (dimension === "ad.device") return AD_DEVICES[value] ?? value;
  if (dimension === "ad.ad_type" || dimension === "ad.match_type") return codeWords(value);
  if (dimension === "social.traffic_source")
    return TRAFFIC_SOURCES[value] ?? codeWords(value.toUpperCase());
  if (dimension === "social.content_type") return CONTENT_TYPES[value] ?? value;
  return value;
}

/** A row's group value for a dimension, null when it has none. */
export function groupOf(row: QueryRow, dimension: string): string | null {
  return row.dimensions?.[dimension] ?? null;
}

/** Compare a value with a number: null sorts after every number, whichever way. */
const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v));

export interface Bar {
  value: string | null;
  label: string;
  amount: string | null;
  previous?: string | null | undefined;
}

/**
 * A breakdown's bars, largest first, at most `limit` of them; values with no data go last. `more`
 * counts the values left out, so the chart can say so: a rate can't be summed into an "Other" bar.
 */
export function breakdownBars(
  response: QueryResponse,
  dimension: string,
  metric: string,
  limit: number | undefined,
): { bars: Bar[]; more: number } {
  const compare = response.compare_rows;
  const all = response.rows.map((row, i) => ({
    value: groupOf(row, dimension),
    label: valueLabel(dimension, groupOf(row, dimension)),
    amount: row.values[metric] ?? null,
    previous: compare ? (compare[i]?.values[metric] ?? null) : undefined,
  }));
  all.sort((a, b) => {
    const x = num(a.amount);
    const y = num(b.amount);
    if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
    return y - x;
  });
  const shown = limit === undefined ? all : all.slice(0, limit);
  return { bars: shown, more: all.length - shown.length };
}

/** A place a map shades: its value under the dimension (a state's name, a country's code). */
export interface MapPlace extends Bar {
  value: string;
  amount: string;
}

/**
 * A map's places, largest first: those with a place and a number. `unplaced` is the row for an
 * unknown place (null, or blank), which the map can't draw but its table lists; `blank` counts places with
 * no data for the metric.
 */
export function mapPlaces(
  response: QueryResponse,
  dimension: string,
  metric: string,
): { places: MapPlace[]; unplaced: Bar | undefined; blank: number } {
  const { bars } = breakdownBars(response, dimension, metric, undefined);
  const places = bars.filter(
    (b): b is MapPlace => b.value !== null && b.value !== "" && b.amount !== null,
  );
  return {
    places,
    unplaced: bars.find((b) => (b.value === null || b.value === "") && b.amount !== null),
    blank: bars.filter((b) => b.value !== null && b.value !== "" && b.amount === null).length,
  };
}

export interface BreakdownRow {
  value: string | null;
  label: string;
  values: Record<string, string | null>;
  /** Each blend's parts in the row, by blend key then part key (ADR 0042). */
  parts?: QueryRow["parts"];
  previous?: Record<string, string | null> | undefined;
}

/**
 * Bars by a breakdown for several metrics: one row per value with every metric's amount, in the
 * order of the first metric's bars (largest first, at most `limit`), `more` left out.
 */
export function breakdownRows(
  response: QueryResponse,
  dimension: string,
  metrics: readonly string[],
  limit: number | undefined,
): { rows: BreakdownRow[]; more: number } {
  const compare = response.compare_rows;
  const first = metrics[0] ?? "";
  const all = response.rows.map((row, i) => ({
    value: groupOf(row, dimension),
    label: valueLabel(dimension, groupOf(row, dimension)),
    values: Object.fromEntries(metrics.map((k) => [k, row.values[k] ?? null])),
    ...(row.parts ? { parts: row.parts } : {}),
    previous: compare
      ? Object.fromEntries(metrics.map((k) => [k, compare[i]?.values[k] ?? null]))
      : undefined,
  }));
  all.sort((a, b) => {
    const x = num(a.values[first]);
    const y = num(b.values[first]);
    if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
    return y - x;
  });
  const shown = limit === undefined ? all : all.slice(0, limit);
  return { rows: shown, more: all.length - shown.length };
}

/**
 * The metrics bars by a breakdown draw: those in the first metric's unit, so one value axis holds
 * them all; the rest are `left`. Stacked only when asked and every metric drawn adds up.
 */
export function barParts(
  module: Pick<ChartModule, "metrics" | "directions" | "stacked">,
  names?: MetricNames,
): {
  parts: MetricInfo[];
  left: MetricInfo[];
  stacked: boolean;
} {
  const all = module.metrics.map((k) => metricInfo(k, module.directions, names));
  const unit = all[0]?.unit;
  const parts = all.filter((m) => m.unit === unit);
  return {
    parts,
    left: all.filter((m) => m.unit !== unit),
    stacked: module.stacked === true && parts.length > 1 && parts.every((m) => canShare(m.key)),
  };
}

/**
 * Whether a metric's values can be shown as shares of a whole: a sum, never a rate or a measure
 * that can't be added across values (a snapshot, weekly reach). A custom metric is a sum.
 */
export function canShare(key: string): boolean {
  // A blend's value is a team's own total: never drawn as shares of something bigger. A custom
  // metric (ADR 0044) may be a rate, which never adds up into a whole, so it isn't either; nor is
  // a picked field, which may count people per period, or overlap across a picked dimension's
  // values.
  if (isBlendKey(key) || isCustomMetricQueryKey(key) || isPickedMetricKey(key)) return false;
  const m = getMetric(baseKey(key));
  if (!m) return true;
  return m.aggregation === "sum" && m.additive;
}

export interface Slice {
  label: string;
  /** The value, as the semantic layer gave it; for "Other", the rest summed for display. */
  amount: string;
  /** Of the total of every value above zero, 0 to 1. */
  share: number;
  /** The compared period's value, when there's a comparison; none for "Other". */
  previous?: string | null | undefined;
  other?: boolean;
}

/**
 * A donut's slices: each value above zero, largest first. At most `limit` slices (2 to
 * MAX_DONUT_SLICES, that by default); past that the smallest are summed as one "Other", so the
 * shares come to the whole. `left` counts values at or below zero, or with no data, which a share
 * can't show. For a metric `canShare` allows.
 */
export function donutSlices(
  response: QueryResponse,
  dimension: string,
  metric: string,
  limit: number | undefined,
): { slices: Slice[]; left: number } {
  const compare = response.compare_rows;
  const all = response.rows.map((row, i) => {
    const amount = row.values[metric] ?? null;
    const previous = compare ? (compare[i]?.values[metric] ?? null) : undefined;
    return {
      label: valueLabel(dimension, groupOf(row, dimension)),
      amount,
      n: num(amount),
      previous,
    };
  });
  const positive = all
    .filter((r): r is typeof r & { amount: string; n: number } => r.n !== null && r.n > 0)
    .sort((a, b) => b.n - a.n);
  const total = positive.reduce((sum, r) => sum + r.n, 0);
  const cap = Math.max(2, Math.min(limit ?? MAX_DONUT_SLICES, MAX_DONUT_SLICES));
  const shown = positive.length > cap ? positive.slice(0, cap - 1) : positive;
  const slices: Slice[] = shown.map((r) => ({
    label: r.label,
    amount: r.amount,
    share: r.n / total,
    previous: r.previous,
  }));
  const rest = positive.slice(shown.length);
  if (rest.length > 0) {
    // Drawn only: the semantic layer's exact values are summed for display, never stored.
    const sum = rest.reduce((s, r) => s + r.n, 0);
    slices.push({ label: "Other", amount: String(sum), share: sum / total, other: true });
  }
  return { slices, left: all.length - positive.length };
}

export interface ComboPart extends MetricInfo {
  draw: "bar" | "line";
}

/**
 * A combo's series, in the module's order: each metric as bars or a line, by its `lines`. A chart
 * has at most two value axes, one per unit (ADR 0019), so a metric in a third unit is left out,
 * named in `left` for the chart to say so. `axes` are the units drawn, left axis first.
 */
export function comboParts(
  module: Pick<ChartModule, "metrics" | "lines" | "directions">,
  names?: MetricNames,
): {
  parts: ComboPart[];
  left: MetricInfo[];
  axes: ValueUnit[];
} {
  const lines = comboLines(module);
  const units: ValueUnit[] = [];
  const parts: ComboPart[] = [];
  const left: MetricInfo[] = [];
  for (const key of module.metrics) {
    const m = metricInfo(key, module.directions, names);
    if (!units.includes(m.unit)) {
      if (units.length === 2) {
        left.push(m);
        continue;
      }
      units.push(m.unit);
    }
    parts.push({ ...m, draw: lines.includes(key) ? "line" : "bar" });
  }
  return { parts, left, axes: units };
}

export interface Step {
  key: string;
  label: string;
  /** The step's total, as the semantic layer gave it. */
  amount: string | null;
  previous?: string | null | undefined;
  /** Of the step before, 0 up; null for the first step, or when it can't be worked out. */
  rate: number | null;
  /**
   * Set when this step and the one before read different sources (ADR 0042), each by name: Backcast
   * never divides one source by another, so there's no rate between them.
   */
  across?: { from: string; to: string } | undefined;
  /** Of the widest step in the same unit, 0 to 1, for the bar. */
  width: number;
}

/** A step's source by name: "Google Ads", a sheet's, or a blend's label. */
function sourceName(key: string, names?: MetricNames): string {
  const info = metricInfo(key, undefined, names);
  if (isBlendKey(key)) return info.label;
  // A custom metric across sources (ADR 0045) is its own: named by its label.
  if (isCustomMetricQueryKey(key)) return info.source ?? info.label;
  return info.source ?? "every source";
}

/**
 * A funnel's steps, in the module's order, from its one total row. A step's rate is its total over
 * the step before's (a ratio of sums), only between two counts that add up and read the same
 * source: there's no rate from spend to clicks, from a step with no data or zero, or from Google
 * Ads clicks to Shopify orders (ADR 0042: Backcast never divides one source by another).
 */
export function funnelSteps(
  response: QueryResponse,
  metrics: readonly string[],
  directions?: Partial<Record<string, Direction>> | undefined,
  names?: MetricNames,
): Step[] {
  const row = response.rows[0];
  const before = response.compare_rows?.[0];
  const values = metrics.map((key) => row?.values[key] ?? null);
  // A bar is against the widest step in the same unit: dollars and clicks never share a scale.
  const widest = new Map<string, number>();
  metrics.forEach((key, i) => {
    const unit = metricInfo(key, undefined, names).unit;
    widest.set(unit, Math.max(widest.get(unit) ?? 0, num(values[i]) ?? 0));
  });
  const counts = (key: string) =>
    metricInfo(key, undefined, names).unit === "count" && canShare(key);
  return metrics.map((key, i) => {
    const amount = values[i] ?? null;
    const n = num(amount);
    const prevKey = metrics[i - 1];
    const prev = i > 0 ? num(values[i - 1]) : null;
    const across = prevKey !== undefined && stepsCrossSources(prevKey, key);
    const rate =
      prevKey !== undefined &&
      !across &&
      counts(key) &&
      counts(prevKey) &&
      n !== null &&
      prev !== null &&
      prev > 0
        ? n / prev
        : null;
    return {
      key,
      label: metricInfo(key, directions, names).label,
      amount,
      previous: response.compare_rows ? (before?.values[key] ?? null) : undefined,
      rate,
      ...(across && prevKey !== undefined
        ? { across: { from: sourceName(prevKey, names), to: sourceName(key, names) } }
        : {}),
      width:
        n !== null && n > 0 ? n / (widest.get(metricInfo(key, undefined, names).unit) ?? n) : 0,
    };
  });
}

export interface TableLine {
  /** The row's label: a dimension value or a period's days. */
  label: string;
  /** By a breakdown: the row's value, null for "(not set)". */
  value?: string | null | undefined;
  key: string;
  /** The row's days. */
  from: string;
  to: string;
  values: Record<string, string | null>;
  /** Each blend's parts in the row, by blend key then part key (ADR 0042). */
  parts?: QueryRow["parts"];
  previous?: Record<string, string | null> | undefined;
  previousParts?: QueryRow["parts"];
  /** The compared row's days, when there's one. */
  previousDays?: { from: string; to: string } | undefined;
}

/**
 * A table's rows in the module's order: by period, oldest first, unless sorted; by a breakdown,
 * by the first metric, largest first, unless sorted. Cut to `limit`.
 */
export function tableLines(
  module: Pick<TableModule, "rows" | "metrics" | "sort" | "limit">,
  response: QueryResponse,
  periodLabel: (row: QueryRow) => string,
): { lines: TableLine[]; more: number } {
  const compare = response.compare_rows;
  const byBreakdown = "breakdown" in module.rows ? module.rows.breakdown : null;
  const lines = response.rows.map((row, i): TableLine => {
    const value = byBreakdown ? groupOf(row, byBreakdown) : null;
    return {
      label: byBreakdown ? valueLabel(byBreakdown, value) : periodLabel(row),
      ...(byBreakdown ? { value } : {}),
      key: byBreakdown ? `v:${value ?? ""}:${i}` : row.from,
      from: row.from,
      to: row.to,
      values: row.values,
      ...(row.parts ? { parts: row.parts } : {}),
      previous: compare?.[i]?.values,
      ...(compare?.[i]?.parts ? { previousParts: compare[i].parts } : {}),
      previousDays: compare?.[i] ? { from: compare[i].from, to: compare[i].to } : undefined,
    };
  });
  const sort =
    module.sort ??
    (byBreakdown ? { by: module.metrics[0] ?? "label", direction: "desc" as const } : null);
  if (sort) {
    const sign = sort.direction === "asc" ? 1 : -1;
    const keyed = lines.map((line, i) => ({ line, i }));
    keyed.sort((a, b) => {
      if (sort.by === "label") {
        const order = byBreakdown ? a.line.label.localeCompare(b.line.label) : a.i - b.i;
        return sign * order || a.i - b.i;
      }
      const x = num(a.line.values[sort.by]);
      const y = num(b.line.values[sort.by]);
      if (x === null || y === null) return x === null ? (y === null ? a.i - b.i : 1) : -1;
      return sign * (x - y) || a.i - b.i;
    });
    lines.splice(0, lines.length, ...keyed.map((k) => k.line));
  }
  const shown = module.limit === undefined ? lines : lines.slice(0, module.limit);
  return { lines: shown, more: lines.length - shown.length };
}

export interface PivotGrid {
  /** One per period, oldest first. */
  columns: { from: string; to: string; label: string }[];
  /** In the table's order, cut to its limit; `total` is the row's own total, a ratio of sums. */
  rows: { key: string; label: string; cells: (string | null)[]; total: string | null }[];
  more: number;
  /** With totals: each period's total, then the whole's. */
  totals?: { cells: (string | null)[]; total: string | null } | undefined;
}

/**
 * A pivot's grid. Rows come from `main` (each value's total for the days, sorted and cut as any
 * table by a breakdown), columns from `cells` (the same values by period). A cell with no row in
 * `cells` is no data, never zero.
 */
export function pivotGrid(
  module: Pick<TableModule, "rows" | "metrics" | "sort" | "limit">,
  main: QueryResponse,
  cells: QueryResponse,
  periodLabel: (row: { from: string; to: string }) => string,
  totals?: { whole?: QueryResponse | undefined; columns?: QueryResponse | undefined } | undefined,
): PivotGrid {
  const dimension = "breakdown" in module.rows ? module.rows.breakdown : "";
  const metric = module.metrics[0] ?? "";
  const seen = new Set<string>();
  const columns: PivotGrid["columns"] = [];
  for (const row of cells.rows) {
    // A period that starts after the last complete day has no data yet: no column, as a chart's
    // line stops there.
    if (seen.has(row.from) || row.from > cells.meta.complete_through) continue;
    seen.add(row.from);
    columns.push({ from: row.from, to: row.to, label: periodLabel(row) });
  }
  columns.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const cellOf = new Map<string, string | null>();
  const id = (value: string | null, from: string) =>
    `${value === null ? "\u0000" : `v${value}`}|${from}`;
  for (const row of cells.rows) {
    cellOf.set(id(groupOf(row, dimension), row.from), row.values[metric] ?? null);
  }
  const { lines, more } = tableLines(module, main, () => "");
  const rows = lines.map((line) => ({
    key: line.key,
    label: line.label,
    cells: columns.map((c) => cellOf.get(id(line.value ?? null, c.from)) ?? null),
    total: line.values[metric] ?? null,
  }));
  // Either half of the totals row shows if its request answered; the other is no data.
  const byPeriod = new Map(totals?.columns?.rows.map((r) => [r.from, r.values[metric] ?? null]));
  return {
    columns,
    rows,
    more,
    totals:
      totals && (totals.whole || totals.columns)
        ? {
            cells: columns.map((c) => byPeriod.get(c.from) ?? null),
            total: totals.whole?.rows[0]?.values[metric] ?? null,
          }
        : undefined,
  };
}

/** A text module's body as paragraphs: split on blank lines, each trimmed, empty ones dropped. */
export function paragraphs(body: string | undefined): string[] {
  return (body ?? "")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
}

/**
 * The points of a small trend line in a 100 by 24 box, or null with fewer than two values. Gaps
 * (no data) break the line rather than drop to zero.
 */
export function sparkPaths(values: readonly (string | null)[]): string | null {
  const nums = values.map((v) => (v === null ? null : Number(v)));
  const known = nums.filter((n): n is number => n !== null && Number.isFinite(n));
  if (known.length < 2) return null;
  const min = Math.min(...known);
  const max = Math.max(...known);
  const span = max - min || 1;
  const step = nums.length > 1 ? 100 / (nums.length - 1) : 0;
  let path = "";
  let open = false;
  nums.forEach((n, i) => {
    if (n === null || !Number.isFinite(n)) {
      open = false;
      return;
    }
    const x = (i * step).toFixed(2);
    const y = (22 - ((n - min) / span) * 20).toFixed(2);
    path += `${open ? "L" : "M"}${x} ${y} `;
    open = true;
  });
  return path.trim();
}

/**
 * The days the open tab's modules compared with, for the line under the controls: read from the
 * answers of the data modules that follow the report's dates and comparison, never worked out
 * apart from them, because the query API shifts only the days that are complete. None when the
 * report compares with nothing, when no such module has a comparison, or when they differ (each
 * card then says its own).
 */
export function comparedDays(run: Pick<TabRun, "resolved" | "modules">): DayRange | null {
  const { resolved } = run;
  if (resolved.compare.value === "none") return null;
  const found = new Map<string, DayRange>();
  for (const m of run.modules) {
    if (m.kind !== "ready" || !isDataModule(m.module)) continue;
    const ignored = m.module.ignore_controls ?? [];
    if (ignored.includes(resolved.range.id) || ignored.includes(resolved.compare.id)) continue;
    const main = m.answers.main;
    const range = main?.ok ? main.response.meta.compare_range : undefined;
    if (range) found.set(`${range.from}/${range.to}`, { from: range.from, to: range.to });
  }
  const [only, ...more] = found.values();
  return only && more.length === 0 ? only : null;
}

/** How a table writes one metric's numbers: its number style and decimals, when it set them. */
export function tableNumbers(
  module: Pick<TableModule, "number_style" | "decimals">,
  key: string,
): Pick<FormatOptions, "compact" | "decimals"> {
  return {
    compact: module.number_style?.[key] === "compact" || undefined,
    decimals: module.decimals?.[key],
  };
}

/**
 * Each metric's largest value (by size) among the rows shown, for shading: never the totals row,
 * which would be the largest in every column and wash the rest out.
 */
export function columnMax(
  rows: readonly { values: Record<string, string | null | undefined> }[],
  keys: readonly string[],
): Record<string, number> {
  return Object.fromEntries(
    keys.map((k) => [
      k,
      Math.max(0, ...rows.map((r) => Math.abs(num(r.values[k]) ?? 0)).filter(Number.isFinite)),
    ]),
  );
}

/** Lightest and deepest shade, as a share of the column's color, short of solid so text reads. */
const SHADE_MIN = 6;
const SHADE_MAX = 36;

/**
 * A cell's shading: its column's `--viz-N` color, deeper the closer it is to the column's largest.
 * None for no data or zero.
 */
export function shade(
  value: string | null | undefined,
  max: number,
  column: number,
): string | undefined {
  const n = num(value);
  if (n === null || !Number.isFinite(n) || n === 0 || max <= 0) return undefined;
  const share = Math.round(SHADE_MIN + (SHADE_MAX - SHADE_MIN) * Math.min(Math.abs(n) / max, 1));
  return `color-mix(in oklab, var(--viz-${(column % 6) + 1}) ${share}%, transparent)`;
}

/**
 * A change column's difference, in words and the metric's unit ("up $1,204", "down 0.40 points"),
 * or null without both values. A percentage's difference is in points, not a percent of a percent.
 */
export function differenceWords(
  value: string | null | undefined,
  previous: string | null | undefined,
  opts: FormatOptions,
): string | null {
  const now = num(value);
  const then = num(previous);
  if (now === null || then === null) return null;
  const d = now - then;
  const write = (n: number) =>
    opts.unit === "percent"
      ? new Intl.NumberFormat(opts.locale, {
          minimumFractionDigits: opts.decimals ?? 2,
          maximumFractionDigits: opts.decimals ?? 2,
        }).format(n)
      : (formatValue(n, opts) ?? "");
  const size = write(Math.abs(d));
  // A change too small to write ("up $0") is no change, as written.
  if (size === write(0)) return "no change";
  if (opts.unit !== "percent") return `${d > 0 ? "up" : "down"} ${size}`;
  return `${d > 0 ? "up" : "down"} ${size} ${size === write(1) ? "point" : "points"}`;
}

/** A tab's runs as the page lays them out: each column with the runs inside it, in order. */
export function inColumns<R extends { kind: string; module?: Module }>(
  runs: readonly R[],
): ({ column: ColumnModule; inside: R[] } | { column: null; run: R })[] {
  const columns = new Map<string, R[]>();
  for (const r of runs) {
    if (r.kind === "ready" && r.module?.type === "column") columns.set(r.module.id, []);
  }
  const out: ({ column: ColumnModule; inside: R[] } | { column: null; run: R })[] = [];
  for (const r of runs) {
    const m = r.kind === "ready" ? r.module : undefined;
    if (m?.type === "column") {
      out.push({ column: m, inside: columns.get(m.id) ?? [] });
    } else if (m?.column !== undefined && columns.has(m.column)) {
      columns.get(m.column)?.push(r);
    } else {
      out.push({ column: null, run: r });
    }
  }
  return out;
}

/** One row a module shows, with a blend's parts in it. */
export interface PartsRow {
  label: string;
  parts: Record<string, string | null>;
}

/**
 * The rows a module shows with one blend's parts in each, in the module's order (ADR 0042: a
 * blend is always one step from its parts): a table's lines sorted and cut as on the page, bars by
 * a breakdown largest first, and anything else as the query answered it, by period. A table's
 * totals row comes last, as "Total".
 */
export function blendRows(
  module: Exclude<DataModule, { type: "kpis" | "scorecard" }>,
  response: QueryResponse,
  key: string,
  periodLabel: (row: Pick<QueryRow, "from" | "to">) => string,
  totals?: QueryResponse | undefined,
): PartsRow[] {
  const own = (parts: QueryRow["parts"]) => parts?.[key] ?? {};
  let rows: PartsRow[];
  if (module.type === "table") {
    rows = tableLines(module, response, periodLabel).lines.map((l) => ({
      label: l.label,
      parts: own(l.parts),
    }));
  } else if (module.breakdown) {
    rows = breakdownRows(response, module.breakdown, module.metrics, module.limit).rows.map(
      (r) => ({ label: r.label, parts: own(r.parts) }),
    );
  } else {
    rows = response.rows.map((r) => ({ label: periodLabel(r), parts: own(r.parts) }));
  }
  const total = totals?.rows[0];
  if (module.type === "table" && total) rows.push({ label: "Total", parts: own(total.parts) });
  return rows;
}
