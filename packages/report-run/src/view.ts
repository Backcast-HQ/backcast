// What a saved report's modules show, worked out from query answers (ADR 0019): names for metrics
// and dimension values, and rows sorted and cut for tables and bar charts. Pure, so each rule is
// unit tested. Numbers stay exact decimal strings until they're drawn.
import {
  BUILT_IN_DIMENSIONS,
  type BuiltInDimension,
  type QueryResponse,
  type QueryRow,
} from "@backcast/core";
import { isDataModule, type DayRange, type TableModule } from "@backcast/reporting";
import {
  getMetric,
  isSourcedKey,
  parseSourcedKey,
  pickedMetricUnit,
  type MetricInfo,
} from "@backcast/semantic";
import { providerName } from "@backcast/semantic/provider-names";
import { inSentence } from "./labels.ts";
import type { TabRun } from "./run.ts";

/** The catalog metric a key reads: `spend` for `spend@meta-ads`. */
export const baseKey = (key: string) => parseSourcedKey(key)?.metric ?? key;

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

/**
 * The names a module's answers give: each custom metric by its label, unit and direction, each
 * picked field by its platform's label, and each sheet's column by its header and its sheet's name.
 */
export function metricNames(responses: readonly QueryResponse[]): Map<string, MetricInfo> {
  const out = new Map<string, MetricInfo>();
  for (const r of responses) {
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
  return m.source ? `${m.name} (${m.source})` : m.label;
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
  // Organic posts (ADR 0052): their caption, format and when they went out, in the brand's zone.
  "post.caption": "Post caption",
  "post.format": "Post format",
  "post.published_date": "Post date",
  "post.weekday": "Post weekday",
  "post.hour": "Post hour",
  // The ids beside the names (ADR 0043), for lookups to name.
  campaign_id: "Campaign ID",
  "email.campaign": "Email campaign",
  "email.campaign_id": "Email campaign ID",
  "email.flow": "Email flow",
  "email.flow_id": "Email flow ID",
  "product.id": "Product ID",
  // Recharge's and Skio's subscriptions (ADR 0048, 0057).
  "subscription.product": "Subscription product",
  "subscription.variant": "Subscription variant",
  "subscription.interval": "Subscription interval",
  "subscription.is_prepaid": "Prepaid",
  "subscription.cancellation_reason": "Cancellation reason",
  "subscription.charge_type": "Charge type",
  // SEO (ADR 0022): a domain's monthly figures by domain and market, and rank tracking's keyword.
  "seo.domain": "SEO domain",
  "seo.market": "SEO market",
  // Calls and form submissions (ADR 0049).
  "call.source": "Call source",
  "call.medium": "Call medium",
  "call.campaign": "Call campaign",
  "call.tracker": "Call tracker",
  "call.tracker_type": "Call tracker type",
  "form.name": "Form name",
  // Affiliate results (ADR 0056): the partner credited, and pending or approved.
  "affiliate.partner": "Affiliate partner",
  "affiliate.state": "Affiliate state",
  "rank.keyword": "Rank keyword",
  // Reviews (ADR 0047): star rating, product or store, and the product reviewed.
  "review.rating": "Review rating",
  "review.subject": "Review subject",
  "review.product": "Review product",
  "post.id": "Post ID",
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

/** A post's format (ADR 0052), as people say it. */
export const POST_FORMATS: Readonly<Record<string, string>> = {
  image: "Image",
  video: "Video",
  carousel: "Carousel",
  reel: "Reel",
  link: "Link",
  status: "Text",
  short: "Short",
  live: "Live",
  document: "Document",
  poll: "Poll",
  reshare: "Repost",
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
  if (dimension === "post.format") return POST_FORMATS[value] ?? value;
  if (dimension === "post.hour") return `${value}:00`;
  return value;
}

/** A row's group value for a dimension, null when it has none. */
export function groupOf(row: QueryRow, dimension: string): string | null {
  return row.dimensions?.[dimension] ?? null;
}

/** Compare a value with a number: null sorts after every number, whichever way. */
export const num = (v: string | null | undefined) =>
  v === null || v === undefined ? null : Number(v);

/**
 * The raw values a lookup had no name for in this answer (ADR 0043, `meta.lookups`), when the
 * dimension is a lookup: they show as they are, with a "no name yet" mark.
 */
export function unnamedIn(response: QueryResponse, dimension: string): ReadonlySet<string> {
  return new Set(response.meta.lookups?.find((l) => l.key === dimension)?.unnamed ?? []);
}

export interface BreakdownRow {
  value: string | null;
  label: string;
  values: Record<string, string | null>;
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

export interface TableLine {
  /** The row's label: a dimension value or a period's days. */
  label: string;
  /** By a breakdown: the row's value, null for "(not set)". */
  value?: string | null | undefined;
  /** A raw value the breakdown's lookup has no name for yet (ADR 0043). */
  unnamed?: true;
  key: string;
  /** The row's days. */
  from: string;
  to: string;
  values: Record<string, string | null>;
  previous?: Record<string, string | null> | undefined;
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
  const unnamed = byBreakdown ? unnamedIn(response, byBreakdown) : new Set<string>();
  const lines = response.rows.map((row, i): TableLine => {
    const value = byBreakdown ? groupOf(row, byBreakdown) : null;
    return {
      label: byBreakdown ? valueLabel(byBreakdown, value) : periodLabel(row),
      ...(byBreakdown ? { value } : {}),
      ...(value !== null && unnamed.has(value) ? { unnamed: true as const } : {}),
      key: byBreakdown ? `v:${value ?? ""}:${i}` : row.from,
      from: row.from,
      to: row.to,
      values: row.values,
      previous: compare?.[i]?.values,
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
