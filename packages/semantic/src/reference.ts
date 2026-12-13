/**
 * The metric reference on the docs site, generated from the catalog and its bindings so it can't
 * drift: `pnpm metric-docs` writes apps/docs/content/docs/metrics, and a test fails when the
 * committed pages differ. Everything here is read from the catalog, the bindings and the warehouse
 * mappings; only the area names and the fixed wording for each catalog flag live here.
 */
import { BUILT_IN_DIMENSIONS } from "@backcast/core";
import { adReach } from "@backcast/db";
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
  type MetricDefinition,
} from "./catalog.ts";
import { isPeriodInput } from "./period.ts";
import { ROUNDED, SELF_CREDITED } from "./query.ts";

/** Areas by the warehouse table a metric reads, in the order the reference lists them. */
export const AREAS = [
  { slug: "sales", title: "Sales", prefix: "shopify_" },
  { slug: "ads", title: "Ads", prefix: "ad_" },
  { slug: "email", title: "Email", prefix: "email_" },
  { slug: "web-analytics", title: "Web analytics", prefix: "web_" },
  { slug: "search", title: "Search", prefix: "search_" },
  { slug: "free-listings", title: "Free listings", prefix: "merchant_" },
  { slug: "social", title: "Social", prefix: "social_" },
  { slug: "crm", title: "CRM", prefix: "crm_" },
  { slug: "no-source-yet", title: "Metrics with no source yet", prefix: null },
] as const;
export type Area = (typeof AREAS)[number];
/** A rate reading more than one area is listed under the first of these: ROAS is an ads metric. */
const AREA_PRIORITY = ["ads", "email", "web-analytics", "search", "free-listings", "social", "crm"];

/** Brand choices that bind every input that waits on one, to see which sources it can read. */
const ID = "00000000-0000-0000-0000-000000000000";
const CHOSEN: BrandChoices = {
  leadEvents: ["lead"],
  leadActions: [{ connectionId: ID, actionId: "0" }],
  purchaseActions: [{ connectionId: ID, actionId: "0" }],
};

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
  dimensions: { key: string; only: string[] | null }[];
}

const providersOfTable = (t: PgTable): string[] =>
  mappings.allMappings.filter((m) => m.table === t).map((m) => m.provider);
const providersOf = (b: Binding): string[] =>
  providersOfTable(b.table).filter((p) => b.providers?.includes(p) ?? true);
const uniq = (xs: Iterable<string>) => [...new Set(xs)].sort();

/** The bindings one part reads in a scope, or why it has none. */
function bindingsOf(part: string, choices: BrandChoices, attributed = false): Binding[] | string {
  const resolved = resolveInput(part, attributed ? "attributed" : "whole_store", "net", choices);
  return "bindings" in resolved ? [...resolved.bindings] : resolved.unbound;
}

/** Reach is read from its own table at the platform's period, not through bindings (period.ts). */
const READ_AT_PERIOD = mappings.allMappings.filter((m) => m.table === adReach);

function partProviders(part: string, choices: BrandChoices, attributed = false): string[] {
  if (isPeriodInput(baseInput(part))) return uniq(READ_AT_PERIOD.map((m) => m.provider));
  const bindings = bindingsOf(part, choices, attributed);
  return typeof bindings === "string" ? [] : uniq(bindings.flatMap(providersOf));
}

function partTables(part: string): string[] {
  if (isPeriodInput(baseInput(part))) return READ_AT_PERIOD.map((m) => getTableName(m.table));
  const bindings = bindingsOf(part, {});
  const read = typeof bindings === "string" ? bindingsOf(part, CHOSEN) : bindings;
  return typeof read === "string" ? [] : read.map((b) => getTableName(b.table));
}

/** Each dimension a part splits by, as the query decides it: every binding, or its re-cut. */
function partDimensions(part: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (isPeriodInput(baseInput(part))) {
    const all = uniq(READ_AT_PERIOD.map((m) => m.provider));
    for (const d of ["platform", "campaign_name"]) out.set(d, all);
    return out;
  }
  let bindings = bindingsOf(part, {});
  if (typeof bindings === "string") bindings = bindingsOf(part, CHOSEN);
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

export function metricEntries(): MetricEntry[] {
  return METRICS.map((metric) => {
    const parts = inputsOf(metric);
    const sources = uniq(parts.flatMap((p) => partProviders(p, {})));
    const chosen = uniq(parts.flatMap((p) => partProviders(p, CHOSEN)));
    const unbound = parts
      .map((p) => (isPeriodInput(baseInput(p)) ? null : bindingsOf(p, {})))
      .find((b): b is string => typeof b === "string");
    const tables = parts.flatMap(partTables);
    const areas = AREAS.filter((a) => a.prefix && tables.some((t) => t.startsWith(a.prefix)));
    const area =
      AREA_PRIORITY.map((s) => areas.find((a) => a.slug === s)).find((a) => a !== undefined) ??
      areas[0] ??
      (AREAS[AREAS.length - 1] as Area);
    // A rate splits by a dimension only when both its parts do (the query checks each input).
    const dims = parts.map(partDimensions);
    const dimensions = [...(dims[0] ?? new Map<string, string[]>())].flatMap(([key]) => {
      if (!dims.every((d) => d.has(key))) return [];
      const covered = uniq(dims.flatMap((d) => d.get(key) ?? [])).filter((p) =>
        sources.includes(p),
      );
      return [{ key, only: covered.length < sources.length ? covered : null }];
    });
    return {
      metric,
      area,
      sources,
      afterSetup: chosen.filter((p) => !sources.includes(p)),
      unbound: unbound ?? null,
      attributed: isRevenueMetric(metric.key)
        ? uniq(parts.flatMap((p) => partProviders(p, CHOSEN, true)))
        : [],
      dimensions,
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
        "≈ Approximate: the platform estimates the denominator, so the value is marked as approximate and the assistant never states it as exact.",
      );
    }
    if (m.pairedRows) {
      out.push(
        "Reads only the rows that report both parts, so a source that reports one part and not the other adds to neither.",
      );
    } else if (m.pairedOn) {
      const on = link(m.pairedOn, entries, e.area);
      out.push(
        `Both parts read only the rows that report ${on}: a source that doesn't report it adds nothing to either part.`,
      );
    }
  } else {
    if (m.aggregation === "last") {
      out.push("A level, not a flow: a period shows its latest day's value, never a sum of days.");
    }
    if (m.aggregation === "distinct") {
      out.push(
        "Counts each one once per period: never added up across days, connections or groups.",
      );
    }
    if (m.byPeriod || isPeriodInput(m.key)) {
      out.push(
        "Has a value only for a period that is exactly one stored period; any other range shows no value, with a warning.",
      );
    } else if (!m.additive && m.aggregation !== "distinct") {
      out.push(
        "Not additive: adding it up across days or sources overcounts the same people, so a total over more than one comes with a warning.",
      );
    }
    if (m.internal) {
      out.push(
        "An intermediate a rate is built from: the API answers it, but metric pickers, the MCP server's list and the assistant don't offer it.",
      );
    }
  }
  for (const input of inputsOf(m).map(baseInput)) {
    const rounded = [...(ROUNDED.get(input) ?? [])].map((p) => names(p).name);
    if (rounded.length > 0) {
      out.push(`≈ Approximate where ${list(rounded)} feeds it: the platform rounds the count.`);
    }
    const credited = [...(SELF_CREDITED.get(input) ?? [])].map((p) => names(p).name);
    if (credited.length > 0) {
      out.push(
        `Each platform credits itself, so a total across ${list(credited)} can count one conversion twice.`,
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
    const stored = [m.numerator, m.denominator].find(isPeriodInput);
    return stored
      ? `${ratio}, within one stored week or month: ${link(stored, entries, area)} is stored at the platform's own period, never summed.`
      : `${ratio}, each summed over the period first: a ratio of sums, never an average of daily rates.`;
  }
  if (isPeriodInput(m.key)) {
    return "Stored at the platform's own period, each week and month, never by day: a value covers exactly one stored week or month of one account or campaign, and is never added up across periods, campaigns or platforms.";
  }
  if (m.byPeriod) {
    return "Stored for each whole day, Monday-to-Sunday week and calendar month, never added up from shorter periods.";
  }
  switch (m.aggregation) {
    case "sum":
      return "Summed over the days in the period.";
    case "last":
      return "The latest day's value in the period, for each account, added across accounts.";
    case "distinct":
      return "Counted once each over the period, by the rows it names.";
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
      `**Whole store or attributed:** reads the whole store (Shopify) by default. Asked for as attributed, it reads the purchase actions the brand picks in ${docs(e.attributed)} instead.${basis}`,
    );
  }
  if (e.dimensions.length > 0) {
    const dims = e.dimensions.map(
      (d) => `\`${d.key}\`${d.only ? ` (${list(d.only.map((p) => names(p).name))} only)` : ""}`,
    );
    const custom = e.dimensions.some((d) => d.key === "campaign_name")
      ? ", and your custom dimensions"
      : "";
    lines.push("", `**Split by:** ${dims.join(", ")}${custom}`);
  }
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
    "- **Daily grain.** Facts are stored by day; weeks, months and totals are computed from the days.",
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
