/**
 * The metric reference on the docs site, generated from the catalog and its bindings so it can't
 * drift: `pnpm metric-docs` writes apps/docs/content/docs/metrics, and a test fails when the
 * committed pages differ. Everything here is read from the catalog, the bindings and the warehouse
 * mappings; only the area names and the fixed wording for each catalog flag live here.
 */
import { BUILT_IN_DIMENSIONS, isIdDimension } from "@backcast/core";
import { mappings } from "@backcast/warehouse";
import { getTableName } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { bindingFor, resolveInput, type Binding, type BrandChoices } from "./bindings.ts";
import {
  baseInput,
  inputsOf,
  isRate,
  isRevenueMetric,
  METRICS,
  pairsOf,
  SOURCE_LABELS,
  type MetricDefinition,
} from "./catalog.ts";
import { isPeriodInput, isSocialPeriodInput, periodTable } from "./period.ts";
import { ROUNDED, SELF_CREDITED } from "./query.ts";

/** Areas by the warehouse table a metric reads, in the order the reference lists them. */
export const AREAS = [
  { slug: "sales", title: "Sales", prefix: "shopify_" },
  { slug: "ads", title: "Ads", prefix: "ad_" },
  { slug: "email", title: "Email and SMS", prefix: "email_" },
  { slug: "web-analytics", title: "Web analytics", prefix: "web_" },
  { slug: "search", title: "Search", prefix: "search_" },
  { slug: "free-listings", title: "Free listings", prefix: "merchant_" },
  { slug: "social", title: "Social", prefix: "social_" },
  { slug: "crm", title: "CRM", prefix: "crm_" },
  { slug: "subscriptions", title: "Subscriptions", prefix: "subscription" },
  // Rank tracking and a domain's monthly figures (ADR 0022): rank_ and seo_ tables.
  { slug: "seo", title: "SEO", prefix: "seo_", also: "rank_" },
  // Product reviews (ADR 0047): review_ tables.
  { slug: "reviews", title: "Reviews", prefix: "review_" },
  // Calls and form submissions (ADR 0049): call_ and form_submission_ tables.
  { slug: "calls", title: "Calls and forms", prefix: "call_", also: "form_submission_" },
  // Affiliate results (ADR 0056): affiliate_ tables.
  { slug: "affiliate", title: "Affiliate", prefix: "affiliate_" },
  { slug: "no-source-yet", title: "Metrics with no source yet", prefix: null },
] as const;
export type Area = (typeof AREAS)[number];
/** A rate reading more than one area is listed under the first of these: ROAS is an ads metric. */
const AREA_PRIORITY = [
  "ads",
  "email",
  "web-analytics",
  "search",
  "free-listings",
  "social",
  "crm",
  "subscriptions",
  "seo",
  "reviews",
  "calls",
  "affiliate",
];

/** Brand choices that bind every input that waits on one, to see which sources it can read. */
const ID = "00000000-0000-0000-0000-000000000000";
const CHOSEN: BrandChoices = {
  leadEvents: ["lead"],
  leadCallRule: "all_calls",
  leadForms: "all_submissions",
  leadActions: [{ connectionId: ID, actionId: "0" }],
  purchaseActions: [{ connectionId: ID, actionId: "0" }],
};

export interface Split {
  key: string;
  only: string[] | null;
}

export interface MetricEntry {
  metric: MetricDefinition;
  area: Area;
  /** Connectors feeding it with no setup, sorted. */
  sources: string[];
  /** Connectors it reads once the brand picks its key events or conversion actions. */
  afterSetup: string[];
  /** Why it has no source without setup, from the bindings. */
  unbound: string | null;
  /** Connectors feeding its attributed scope, for revenue and orders and their rates. */
  attributed: string[];
  /** The dimensions it splits by, each with the connectors that split when not all do. */
  dimensions: Split[];
  /** The same, read as attributed. */
  attributedDimensions: Split[];
}

const providersOfTable = (t: PgTable): string[] =>
  mappings.tableFeeds.filter((m) => m.table === t).map((m) => m.provider);
const providersOf = (b: Binding): string[] =>
  providersOfTable(b.table).filter(
    (p) => (b.providers?.includes(p) ?? true) && (b.sources?.includes(p) ?? true),
  );
const uniq = (xs: Iterable<string>) => [...new Set(xs)].sort();

/** The bindings one part reads in a scope, or why it has none. */
function bindingsOf(part: string, choices: BrandChoices, attributed = false): Binding[] | string {
  const resolved = resolveInput(part, attributed ? "attributed" : "whole_store", "net", choices);
  return "bindings" in resolved ? [...resolved.bindings] : resolved.unbound;
}

/** Reach is read from its own table at the platform's period, not through bindings (period.ts). */
const readAtPeriod = (input: string) =>
  mappings.allMappings.filter((m) => m.table === periodTable(input));

function partProviders(part: string, choices: BrandChoices, attributed = false): string[] {
  if (isPeriodInput(baseInput(part))) {
    return uniq(readAtPeriod(baseInput(part)).map((m) => m.provider));
  }
  const bindings = bindingsOf(part, choices, attributed);
  return typeof bindings === "string" ? [] : uniq(bindings.flatMap(providersOf));
}

function partTables(part: string): string[] {
  if (isPeriodInput(baseInput(part))) {
    return uniq(readAtPeriod(baseInput(part)).map((m) => getTableName(m.table)));
  }
  const bindings = bindingsOf(part, {});
  const read = typeof bindings === "string" ? bindingsOf(part, CHOSEN) : bindings;
  return typeof read === "string" ? [] : read.map((b) => getTableName(b.table));
}

/** Each dimension a part splits by, as the query decides it: every binding, or its re-cut. */
export function partDimensions(part: string, attributed: boolean): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (isPeriodInput(baseInput(part))) {
    const all = uniq(readAtPeriod(baseInput(part)).map((m) => m.provider));
    // Organic reach carries no campaign (ADR 0046).
    const by = isSocialPeriodInput(baseInput(part)) ? ["platform"] : ["platform", "campaign_name"];
    for (const d of by) out.set(d, all);
    return out;
  }
  // With the brand's choices, so a split that leaves out a source added by setup says so.
  const bindings = bindingsOf(part, CHOSEN, attributed);
  if (typeof bindings === "string") return out;
  const all = bindings;
  out.set("platform", uniq(all.flatMap(providersOf)));
  for (const d of BUILT_IN_DIMENSIONS.filter((x) => x !== "platform")) {
    const read = all.map((b) => bindingFor(b, [d]));
    const splits =
      read.some((b) => b !== null) &&
      read.every((b, i) => b !== null || all[i]?.providers !== undefined);
    if (!splits) continue;
    const covered = read.flatMap((b, i) => {
      if (b === null) return [];
      if (b === all[i] || !b.providers) return providersOf(b);
      const own = b.dimensionProviders?.[d as keyof typeof b.dimensionProviders];
      return providersOf(b).filter((p) => own?.includes(p) ?? true);
    });
    out.set(d, uniq(covered));
  }
  return out;
}

/**
 * A rate's splits: those both its parts have, each covering the platforms that report both, since
 * a group missing either part has no value (ROAS by platform: Shopify's revenue, Meta's spend).
 */
function splitsOf(parts: readonly string[], attributed: boolean, all: readonly string[]): Split[] {
  const dims = parts.map((p) => partDimensions(p, attributed));
  return [...(dims[0] ?? new Map<string, string[]>())].flatMap(([key, first]) => {
    const covered = dims.reduce((ps, d) => ps.filter((p) => d.get(key)?.includes(p)), first);
    if (covered.length === 0) return [];
    // The id dimensions (ADR 0043) are listed once lookup tables are on for every install.
    if (isIdDimension(key)) return [];
    // Only LinkedIn has campaign groups (bindings.ts campaignGroupOf): without it, all "(not set)".
    if (key === "ad.campaign_group" && !covered.includes("linkedin-ads")) return [];
    return [{ key, only: all.every((p) => covered.includes(p)) ? null : covered }];
  });
}

/** The connectors feeding every part; none when any part has none, since the rate is then null. */
function sourcesOf(parts: readonly string[], choices: BrandChoices, attributed = false): string[] {
  const each = parts.map((p) => partProviders(p, choices, attributed));
  return each.some((ps) => ps.length === 0) ? [] : uniq(each.flat());
}

export function metricEntries(): MetricEntry[] {
  return METRICS.map((metric) => {
    const parts = inputsOf(metric);
    // A rate's `notFrom` sources feed its parts but never it (ADR 0058).
    const not: readonly string[] = isRate(metric) ? (metric.notFrom ?? []) : [];
    const sources = sourcesOf(parts, {}).filter((p) => !not.includes(p));
    const chosen = sourcesOf(parts, CHOSEN).filter((p) => !not.includes(p));
    const unbound = parts
      .map((p) => (isPeriodInput(baseInput(p)) ? null : bindingsOf(p, {})))
      .find((b): b is string => typeof b === "string");
    const tables = chosen.length > 0 ? parts.flatMap(partTables) : [];
    const areas = AREAS.filter((a) => {
      const prefixes = [a.prefix, "also" in a ? a.also : null];
      return tables.some((t) => prefixes.some((p) => p !== null && t.startsWith(p)));
    });
    const area =
      AREA_PRIORITY.map((s) => areas.find((a) => a.slug === s)).find((a) => a !== undefined) ??
      areas[0] ??
      (AREAS[AREAS.length - 1] as Area);
    const attributed = isRevenueMetric(metric.key) ? sourcesOf(parts, CHOSEN, true) : [];
    return {
      metric,
      area,
      sources,
      afterSetup: chosen.filter((p) => !sources.includes(p)),
      unbound: unbound ?? null,
      attributed,
      dimensions: splitsOf(parts, false, chosen),
      attributedDimensions: attributed.length > 0 ? splitsOf(parts, true, attributed) : [],
    };
  });
}

// Rendering. Connector names and doc pages come from the caller, read from the connectors.
export interface ConnectorDoc {
  name: string;
  /** The connector's page, relative to the metrics folder. */
  href: string;
}

const UNITS: Record<MetricDefinition["unit"], string> = {
  count: "Count",
  currency: "Amount in the brand's reporting currency",
  percent: "Percent",
  ratio: "Ratio",
  seconds: "Duration, shown as minutes and seconds",
};
const DIRECTIONS: Record<MetricDefinition["direction"], string> = {
  up: "higher is better",
  down: "lower is better",
  neutral: "neither higher nor lower is better",
};

function link(key: string, entries: readonly MetricEntry[], from: Area): string {
  const e = entries.find((x) => x.metric.key === key);
  if (!e) return `\`${key}\``;
  const page = e.area.slug === from.slug ? "" : `./${e.area.slug}.mdx`;
  return `[${e.metric.label}](${page}#${key})`;
}

const list = (xs: readonly string[]) =>
  xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

function warnings(e: MetricEntry, entries: readonly MetricEntry[], names: Names): string[] {
  const m = e.metric;
  const out: string[] = [];
  if (isRate(m)) {
    if (m.approximate) {
      out.push(
        "≈ Approximate: the platform estimates the denominator, so the value is marked as approximate and the assistant never states it as exact. On a day the platform reports only a bound (a share under 10%, or lost over 90%), the value is a bound, with a warning.",
      );
    }
    if (m.pairedRows) {
      out.push(
        "Reads only the rows that report both parts, so a source that reports one part and not the other adds to neither.",
      );
    } else if (pairsOf(m).length > 0) {
      const links = (ps: readonly string[]) => list(ps.map((p) => link(p, entries, e.area)));
      // Bindings that name their platforms pair by platform, not by row (bindings.ts resolvePaired).
      const byPlatform = pairsOf(m).filter((p) => {
        const pairing = bindingsOf(p, CHOSEN);
        return typeof pairing !== "string" && pairing.every((b) => b.providers);
      });
      const byRow = pairsOf(m).filter((p) => !byPlatform.includes(p));
      const platforms = `the platforms (and, for chosen actions, the accounts) that report ${links(byPlatform)}`;
      out.push(
        byRow.length === 0
          ? `Both parts read only ${platforms}: their whole spend or clicks count, not only the campaigns with one.`
          : byPlatform.length === 0
            ? `Both parts read only the rows that report ${links(byRow)}: a source that doesn't report it adds nothing to either part.`
            : `Both parts read only ${platforms}, and of theirs only the rows that report ${links(byRow)}.`,
      );
    }
  } else {
    if (m.aggregation === "last") {
      out.push(
        m.opening
          ? "A level, not a flow: a period shows the value on the day before it starts, and none when nothing was read that day, never a guess."
          : "A level, not a flow: a period shows its latest day's value, never a sum of days.",
      );
    }
    if (m.aggregation === "distinct") {
      out.push(
        "Counts each one once per period: never added up across days, connections or groups.",
      );
    }
    if (m.aggregation === "cumulative") {
      out.push(
        "A running total: a period shows everything up to its last day, so periods never add up to a longer one's.",
      );
    }
    if (isSocialPeriodInput(m.key)) {
      out.push(
        "A row has a value only when it is exactly one stored period of one account: a day, the 7 or 28 days ending on a day, or a calendar month, as the platform stores them. A total over two accounts, or any other range, shows no value, with a warning.",
      );
    } else if (isPeriodInput(m.key)) {
      out.push(
        "A row has a value only when it covers exactly one stored week or month (the current one counts, to date) of one account, or, split by campaign, one campaign. A total over two accounts, or a platform with two, shows no value, with a warning.",
      );
    } else if (m.monthly) {
      out.push(
        "Has a value only for exactly one whole calendar month, of one domain in one market: a week, a day, a range of months, or a total over two domains or markets shows no value, with a warning. The month in progress has none until it's over. A query by `seo.domain` adds the competitors saved on the brand, each its own row.",
      );
    } else if (m.byPeriod) {
      out.push(
        "Has a value only for exactly one whole day, Monday-to-Sunday week or calendar month; any other range shows no value, with a warning. A filter keeping more than one value of a dimension it isn't grouped by leaves it with no value too.",
      );
    }
    if (m.key === "ads_launched") {
      out.push(
        "Counts each ad once, on its first day with impressions. An account's first day loaded launches nothing: its ads may have started before the history Backcast holds.",
      );
    }
    if (m.internal) {
      out.push(
        "An intermediate a rate is built from: the API answers it, but metric pickers, the MCP server's list and the assistant don't offer it.",
      );
    }
  }
  for (const [provider, label] of Object.entries(SOURCE_LABELS[m.key] ?? {})) {
    out.push(`From ${names(provider).name}: ${label} (\`${m.key}@${provider}\`).`);
  }
  for (const input of inputsOf(m).map(baseInput)) {
    const rounded = [...(ROUNDED.get(input) ?? [])].map((p) => names(p).name);
    if (rounded.length > 0) {
      out.push(`≈ Approximate where ${list(rounded)} feeds it: the platform rounds the count.`);
    }
    const synced = bindingsOf(input, CHOSEN);
    if (typeof synced !== "string" && synced.some((b) => b.syncedDays)) {
      const by = uniq(synced.filter((b) => b.syncedDays).flatMap(providersOf));
      out.push(
        `${list(by.map((p) => names(p).name))} writes no row for a day with nothing to count: a day its connection has synced reads 0, and a day before its history or after its last sync is no data.`,
      );
    }
    const credited = [...(SELF_CREDITED.get(input) ?? [])].map((p) => names(p).name);
    if (credited.length > 0) {
      out.push(
        `Each platform credits itself, so a total across ${list(credited)} can count one conversion or lead twice.`,
      );
    }
  }
  if (e.sources.length === 0) {
    out.push("Until it has a source, a query answers no data for it, never zero.");
  }
  return [...new Set(out)];
}

type Names = (provider: string) => ConnectorDoc;

function calculation(m: MetricDefinition, entries: readonly MetricEntry[], area: Area): string {
  if (isRate(m)) {
    const scale =
      m.unit === "seconds" && m.multiplier === 60
        ? " × 60 (minutes to seconds)"
        : m.multiplier !== 1
          ? ` × ${m.multiplier}`
          : "";
    const ratio = `${link(m.numerator, entries, area)} ÷ ${link(m.denominator, entries, area)}${scale}`;
    const stored = [m.numerator, m.denominator].filter(isPeriodInput);
    if (stored.length > 0) {
      const which =
        stored.length === 2 ? "both parts are" : `${link(stored[0] ?? "", entries, area)} is`;
      return `${ratio}, within one stored week or month: ${which} stored at the platform's own period, never summed.`;
    }
    const distinct = [m.numerator, m.denominator].some(
      (k) => entries.find((x) => x.metric.key === k)?.metric.aggregation === "distinct",
    );
    return distinct
      ? `${ratio}, each totaled over the period first (a distinct count counts each one once over the whole period): a ratio of totals, never an average of daily rates.`
      : `${ratio}, each summed over the period first: a ratio of sums, never an average of daily rates.`;
  }
  if (isSocialPeriodInput(m.key)) {
    return "Stored at the platform's own periods, each dated on its last day: a day, the 7 or 28 days ending on a day (Facebook Pages), or a Monday-to-Sunday week or calendar month (Instagram). A value is one stored period of one account, never added up across periods, days or accounts.";
  }
  if (isPeriodInput(m.key)) {
    return "Stored at the platform's own period, each week and month, never by day: a value covers exactly one stored week or month of one account or campaign, and is never added up across periods, campaigns or platforms.";
  }
  if (m.monthly) {
    return "A level as of each calendar month, stored by month: never added across months, domains or markets.";
  }
  if (m.byPeriod) {
    return "Stored for each whole day, Monday-to-Sunday week and calendar month, never added up from shorter periods.";
  }
  switch (m.aggregation) {
    case "sum":
      return "Summed over the days in the period.";
    case "last":
      return m.opening
        ? "The value on the day before the period starts, for each account, added across accounts."
        : "The latest day's value in the period, for each account, added across accounts.";
    case "distinct":
      return "Each one counted once over the whole period, however many days, connections or groups it appears in.";
    case "cumulative":
      return "Summed over every day up to the period's last, not only the period's: a running total since the source's first day.";
  }
}

function entryText(e: MetricEntry, entries: readonly MetricEntry[], names: Names): string {
  const m = e.metric;
  const docs = (ps: readonly string[]) =>
    list(ps.map((p) => `[${names(p).name}](${names(p).href})`));
  const lines = [
    `## ${m.label} [#${m.key}]`,
    "",
    `Key \`${m.key}\` · ${UNITS[m.unit]} · By default ${DIRECTIONS[m.direction]}`,
    "",
    `**How it's calculated:** ${calculation(m, entries, e.area)}`,
  ];
  if (m.unit === "currency") {
    lines.push(
      "",
      isRate(m)
        ? "**Currency:** amounts are converted to the brand's reporting currency at each day's rate before dividing."
        : "**Currency:** stored in each source's own currency, converted to the brand's reporting currency at each day's rate.",
    );
  }
  const setup = "the brand's setup (its chosen key events or conversion actions)";
  const reason = e.unbound ? ` (\`${e.unbound}\`)` : "";
  const sources =
    e.sources.length > 0
      ? `${docs(e.sources)}${e.afterSetup.length > 0 ? `; after ${setup}, also ${docs(e.afterSetup)}` : ""}.`
      : e.afterSetup.length > 0
        ? `${docs(e.afterSetup)}, once ${setup} is done${reason}.`
        : `none yet${reason}.`;
  lines.push("", `**Sources:** ${sources}`);
  if (e.attributed.length > 0) {
    const basis = inputsOf(m).some((p) => baseInput(p) === "revenue")
      ? " Whole-store revenue is net sales by default, or Shopify's gross sales when a report or query asks for gross."
      : "";
    lines.push(
      "",
      `**Whole store or attributed:** reads the whole store (Shopify) by default. Asked for as attributed, it reads the purchase actions the brand picks in ${docs(e.attributed)} instead. A total of more than one platform's attributed values can count one sale twice, and comes with a warning.${basis}`,
    );
  }
  const splits = (label: string, ds: readonly Split[]) => {
    if (ds.length === 0) return;
    const dims = ds.map((d) => {
      const only = d.only ? ` (${list(d.only.map((p) => names(p).name))} only)` : "";
      // Other platforms' rows are "(not set)".
      return d.key === "ad.campaign_group"
        ? `\`${d.key}\` (values from LinkedIn Ads only)`
        : `\`${d.key}\`${only}`;
    });
    const custom = ds.some((d) => d.key === "campaign_name") ? ", and your custom dimensions" : "";
    lines.push("", `**${label}:** ${dims.join(", ")}${custom}.`);
  };
  splits(e.attributed.length > 0 ? "Split by, whole store" : "Split by", e.dimensions);
  splits("Split by, attributed", e.attributedDimensions);
  const notes = warnings(e, entries, names);
  if (notes.length > 0) lines.push("", "**Notes:**", "", ...notes.map((n) => `- ${n}`));
  return lines.join("\n");
}

const frontmatter = (title: string, description: string) =>
  `---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\n---\n\n{/* Generated by \`pnpm metric-docs\` from the metric catalog. Don't edit by hand. */}\n`;

/** Every page of the reference, by file name in the metrics folder. */
export function metricPages(names: Names): Map<string, string> {
  const entries = metricEntries();
  const pages = new Map<string, string>();
  const used = AREAS.filter((a) => entries.some((e) => e.area.slug === a.slug));
  const index = [
    frontmatter(
      "Metric reference",
      "Every metric in Backcast's catalog, with how it's calculated, where it comes from and how it splits.",
    ),
    "Every metric is defined once, in the metric catalog, and dashboards, reports, targets, the API, the MCP server and the assistant all read it the same way. These pages are generated from the catalog, so they match what Backcast computes.",
    "",
    "A few rules hold for every metric:",
    "",
    "- **Daily grain.** Facts are stored by day, and weeks, months and totals are computed from the days, except a few measures a platform can't add up by day (reach, GA4's users), stored at their own period.",
    "- **Splits combine with care.** Each metric's splits are listed one at a time; a few don't combine in one query, such as Search Console's query with its device.",
    "- **Rates are ratios of sums.** A rate over a period divides the period's summed numerator by its summed denominator, never averages daily rates.",
    "- **No data isn't zero.** A day no source reported has no value, not 0.",
    "- **Currency.** Amounts are converted to the brand's reporting currency at each day's rate, before any rate is computed.",
    "- **Direction is a default.** Reports, views and targets can choose whether up or down is good news.",
  ];
  for (const area of used) {
    const own = entries.filter((e) => e.area.slug === area.slug);
    index.push("", `## ${area.title}`, "", "| Metric | Key | Unit |", "| --- | --- | --- |");
    for (const e of own) {
      index.push(
        `| [${e.metric.label}](./${area.slug}.mdx#${e.metric.key}) | \`${e.metric.key}\` | ${e.metric.unit} |`,
      );
    }
    const body = own.map((e) => entryText(e, entries, names)).join("\n\n");
    const title = area.prefix ? `${area.title} metrics` : area.title;
    const about = area.prefix
      ? `Every metric in the ${area.title} area of Backcast's catalog.`
      : "Metrics in Backcast's catalog that no connector feeds yet.";
    pages.set(`${area.slug}.mdx`, `${frontmatter(title, about)}\n${body}\n`);
  }
  pages.set("index.mdx", `${index.join("\n")}\n`);
  pages.set(
    "meta.json",
    `${JSON.stringify({ title: "Metric reference", pages: ["index", ...used.map((a) => a.slug)] })}\n`,
  );
  return pages;
}
