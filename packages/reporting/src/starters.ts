// Starter templates (ADR 0019): reports in code, written per brand type where the headline
// differs, reviewed like the catalog. A report made from a starter copies its definition, so a
// later change here never changes a report already made. Nothing here touches a database.
import type { Controls } from "./controls.ts";
import { DEFINITION_VERSION, type Module, type ReportDefinition } from "./definition.ts";
import { sourceTab, type StarterSources } from "./sources.ts";

/** The kinds of business a brand can be (ADR 0012). */
export const BRAND_TYPES = ["online_store", "lead_generation", "both"] as const;
export type BrandType = (typeof BRAND_TYPES)[number];

/** What a starter adapts to: the brand's type and the custom dimensions it has. */
export interface StarterContext {
  brandType: BrandType;
  /** The brand's custom dimension keys. A starter splits by `channel` only when it's here. */
  dimensions: readonly string[];
  /**
   * What each metric is for the brand (ADR 0042), so a starter reads its
   * sources, never a total Backcast made. Absent, the starters read catalog
   * metrics as written.
   */
  sources?: StarterSources | undefined;
}

export interface StarterTab {
  id: string;
  name: string;
  modules: Module[];
}

export interface Starter {
  key: string;
  name: string;
  description: string;
  /** The brand types it suits; it's offered to others too, after these. */
  suits: readonly BrandType[];
  /** The providers its metrics come from, any one of which fills it; empty for any connection. */
  providers: readonly string[];
  /** Its tab, for this brand. Module ids start with the tab's id, so tabs combine. */
  tab: (ctx: StarterContext) => StarterTab;
}

/** A place starters come from. The core has one, the starters in code (ADR 0019). */
export interface TemplateSource {
  name: string;
  list: (ctx: StarterContext) => readonly Starter[];
}

const ALL: readonly BrandType[] = BRAND_TYPES;
const sells = (t: BrandType) => t !== "lead_generation";
const leads = (t: BrandType) => t !== "online_store";

/** What counts as a result, by brand type: orders and revenue, leads, or both. */
function results(t: BrandType): string[] {
  return [...(sells(t) ? ["revenue", "orders"] : []), ...(leads(t) ? ["leads"] : [])];
}

/** The cost of a result, by brand type. */
function resultCosts(t: BrandType): string[] {
  return [...(sells(t) ? ["roas", "cost_per_order"] : []), ...(leads(t) ? ["cost_per_lead"] : [])];
}

/** A breakdown by channel, kept only when the brand has a `channel` dimension. */
function byChannel(ctx: StarterContext, module: Module): Module[] {
  return ctx.dimensions.includes("channel") ? [module] : [];
}

/** The brand type's headline metrics, as the Overview and the monthly report show them. */
export function headlineMetrics(t: BrandType): string[] {
  if (t === "online_store") {
    return ["revenue", "orders", "aov", "sessions", "spend", "roas", "cost_per_order", "ctr"];
  }
  if (t === "lead_generation") {
    return [
      "leads",
      "cost_per_lead",
      "sessions",
      "spend",
      "clicks",
      "ctr",
      "organic_sessions",
      "search_clicks",
    ];
  }
  return ["revenue", "orders", "roas", "leads", "cost_per_lead", "sessions", "spend", "ctr"];
}

/**
 * The monthly report (ADR 0019): the brand type's headline numbers against the month before and
 * against the same month a year before, how each target did, and the first headline metric by day.
 * A whole calendar month compares with the calendar month before (ADR 0009, amended 2026-12-10).
 */
const monthly: Starter = {
  key: "monthly",
  name: "Monthly report",
  description:
    "Headline numbers against the month before and a year before, targets, and the first by day.",
  suits: ALL,
  providers: [],
  tab: (ctx) => {
    const headline = headlineMetrics(ctx.brandType);
    return {
      id: "monthly",
      name: "Monthly report",
      modules: [
        { id: "monthly-headline", type: "kpis", metrics: headline, targets: true },
        {
          id: "monthly-year",
          type: "kpis",
          title: "Against a year before",
          metrics: headline,
          ignore_controls: ["compare"],
          compare: "previous_year",
        },
        { id: "monthly-targets", type: "targets" },
        {
          id: "monthly-daily",
          type: "chart",
          chart: "line",
          metrics: [headline[0] ?? "sessions"],
          granularity: "day",
        },
      ],
    };
  },
};

const summary: Starter = {
  key: "summary",
  name: "Summary",
  description:
    "Headline numbers from reach to results, traffic and results over time, and paid media.",
  suits: ALL,
  providers: [],
  tab: (ctx) => {
    const headline =
      ctx.brandType === "online_store"
        ? ["revenue", "orders", "aov", "sessions", "spend", "roas"]
        : ctx.brandType === "lead_generation"
          ? ["leads", "cost_per_lead", "sessions", "spend", "clicks", "ctr"]
          : ["revenue", "orders", "leads", "sessions", "spend", "roas"];
    const first = results(ctx.brandType)[0] ?? "sessions";
    return {
      id: "summary",
      name: "Summary",
      modules: [
        {
          id: "summary-headline",
          type: "kpis",
          title: "Headline",
          metrics: headline,
          spark: true,
          targets: true,
        },
        {
          id: "summary-sessions",
          type: "chart",
          chart: "area",
          metrics: ["sessions"],
          width: "half",
        },
        { id: "summary-results", type: "chart", chart: "line", metrics: [first], width: "half" },
        {
          id: "summary-paid",
          type: "table",
          title: "Paid media",
          rows: { breakdown: "platform" },
          metrics: [
            "spend",
            "clicks",
            "ctr",
            ...results(ctx.brandType),
            ...resultCosts(ctx.brandType),
          ],
          totals: true,
        },
      ],
    };
  },
};

const siteTraffic: Starter = {
  key: "site-traffic",
  name: "Site traffic",
  description: "Sessions, page views and organic sessions, over time and week by week.",
  suits: ALL,
  providers: ["ga4"],
  tab: () => ({
    id: "site-traffic",
    name: "Site traffic",
    modules: [
      {
        id: "site-traffic-headline",
        type: "kpis",
        metrics: ["sessions", "page_views", "organic_sessions"],
        spark: true,
      },
      { id: "site-traffic-sessions", type: "chart", chart: "area", metrics: ["sessions"] },
      {
        id: "site-traffic-weeks",
        type: "table",
        title: "Week by week",
        rows: { period: "week" },
        metrics: ["sessions", "page_views", "organic_sessions"],
        totals: true,
      },
    ],
  }),
};

const paidMedia: Starter = {
  key: "paid-media",
  name: "Paid media",
  description: "Spend, clicks and what they bought, over time, by platform and by campaign.",
  suits: ALL,
  providers: ["google-ads", "meta-ads", "tiktok-ads"],
  tab: (ctx) => {
    const res = [...results(ctx.brandType), ...resultCosts(ctx.brandType)];
    return {
      id: "paid-media",
      name: "Paid media",
      modules: [
        {
          id: "paid-media-headline",
          type: "kpis",
          // A KPI row holds 8: a brand that's both has 6 results and costs, so it drops CTR here
          // (the campaigns table keeps it).
          metrics: ["spend", "clicks", ...(ctx.brandType === "both" ? [] : ["ctr"]), ...res],
          spark: true,
          targets: true,
        },
        { id: "paid-media-spend", type: "chart", chart: "bar", metrics: ["spend"], width: "half" },
        {
          id: "paid-media-platforms",
          type: "chart",
          chart: "bar",
          metrics: ["spend"],
          breakdown: "platform",
          width: "half",
        },
        ...byChannel(ctx, {
          id: "paid-media-channels",
          type: "chart",
          chart: "bar",
          metrics: ["spend"],
          breakdown: "channel",
        }),
        {
          id: "paid-media-campaigns",
          type: "table",
          title: "Campaigns",
          rows: { breakdown: "campaign_name" },
          metrics: ["spend", "impressions", "clicks", "ctr", "cost_per_click", ...res],
          limit: 20,
          totals: true,
        },
      ],
    };
  },
};

const organicSearch: Starter = {
  key: "organic-search",
  name: "Organic search",
  description: "Search impressions, clicks and click-through rate, over time and month by month.",
  suits: ALL,
  providers: ["gsc"],
  tab: () => ({
    id: "organic-search",
    name: "Organic search",
    modules: [
      {
        id: "organic-search-headline",
        type: "kpis",
        metrics: ["search_impressions", "search_clicks", "search_ctr", "organic_sessions"],
        spark: true,
      },
      {
        id: "organic-search-clicks",
        type: "chart",
        chart: "line",
        metrics: ["search_clicks"],
        width: "half",
      },
      {
        id: "organic-search-impressions",
        type: "chart",
        chart: "line",
        metrics: ["search_impressions"],
        width: "half",
      },
      {
        id: "organic-search-months",
        type: "table",
        title: "Month by month",
        rows: { period: "month" },
        metrics: ["search_impressions", "search_clicks", "search_ctr", "organic_sessions"],
        totals: true,
      },
    ],
  }),
};

const email: Starter = {
  key: "email",
  name: "Email",
  description: "Emails delivered, opens, clicks and their rates, over time.",
  suits: ALL,
  providers: ["klaviyo"],
  tab: () => ({
    id: "email",
    name: "Email",
    modules: [
      {
        id: "email-headline",
        type: "kpis",
        metrics: [
          "delivered",
          "opens",
          "open_rate",
          "email_clicks",
          "click_rate",
          "unsubscribe_rate",
        ],
        spark: true,
      },
      { id: "email-opens", type: "chart", chart: "line", metrics: ["opens"], width: "half" },
      {
        id: "email-clicks",
        type: "chart",
        chart: "line",
        metrics: ["email_clicks"],
        width: "half",
      },
    ],
  }),
};

const storeSales: Starter = {
  key: "store-sales",
  name: "Store sales",
  description: "Gross sales, discounts, returns, net sales, orders and order value, by period.",
  suits: ["online_store", "both"],
  providers: ["shopify"],
  tab: () => ({
    id: "store-sales",
    name: "Store sales",
    modules: [
      {
        id: "store-sales-headline",
        type: "kpis",
        metrics: ["gross_sales", "discounts", "returns", "revenue", "orders", "aov"],
        spark: true,
        targets: true,
      },
      {
        id: "store-sales-revenue",
        type: "chart",
        chart: "bar",
        metrics: ["revenue"],
        granularity: "week",
      },
      {
        id: "store-sales-months",
        type: "table",
        title: "Month by month",
        rows: { period: "month" },
        metrics: ["gross_sales", "discounts", "returns", "revenue", "orders", "aov"],
        totals: true,
      },
    ],
  }),
};

const leadsStarter: Starter = {
  key: "leads",
  name: "Leads",
  description: "Leads, cost per lead and spend, over time and by platform, with targets.",
  suits: ["lead_generation", "both"],
  providers: ["ga4"],
  tab: () => ({
    id: "leads",
    name: "Leads",
    modules: [
      {
        id: "leads-headline",
        type: "kpis",
        metrics: ["leads", "cost_per_lead", "spend"],
        spark: true,
        targets: true,
      },
      { id: "leads-trend", type: "chart", chart: "bar", metrics: ["leads"], width: "half" },
      { id: "leads-cost", type: "chart", chart: "line", metrics: ["cost_per_lead"], width: "half" },
      {
        id: "leads-platforms",
        type: "table",
        title: "By platform",
        rows: { breakdown: "platform" },
        metrics: ["leads", "spend", "cost_per_lead"],
        totals: true,
      },
      { id: "leads-targets", type: "targets" },
    ],
  }),
};

/** A starter whose tab reads the brand's sources, when the context gives them (ADR 0042). */
const sourced = (starter: Starter): Starter => ({
  ...starter,
  tab: (ctx) => sourceTab(starter.tab(ctx), ctx.sources),
});

/** Every starter in code, in the order the picker lists them. */
export const STARTERS: readonly Starter[] = [
  monthly,
  summary,
  siteTraffic,
  paidMedia,
  organicSearch,
  email,
  storeSales,
  leadsStarter,
].map(sourced);

/** The core's template source: the starters in code, those that suit the brand first. */
export const CORE_STARTERS: TemplateSource = {
  name: "Starters",
  list: (ctx) => [
    ...STARTERS.filter((s) => s.suits.includes(ctx.brandType)),
    ...STARTERS.filter((s) => !s.suits.includes(ctx.brandType)),
  ],
};

/** The starters "All starters" makes, one tab each: those that suit the brand. */
export function defaultStarters(ctx: StarterContext): Starter[] {
  return STARTERS.filter((s) => s.suits.includes(ctx.brandType));
}

/** A starter report's controls: last month against the month before, both changeable. */
export function starterControls(): Controls {
  return [
    { id: "dates", type: "date_range", interactive: true, default: "last_month" },
    { id: "compare", type: "compare", interactive: true, default: "previous_period" },
  ];
}

/** A report of the starters' tabs, in order, with the starter controls. */
export function starterDefinition(
  starters: readonly Starter[],
  ctx: StarterContext,
): ReportDefinition {
  return {
    version: DEFINITION_VERSION,
    controls: starterControls(),
    tabs: starters.map((s) => s.tab(ctx)),
  };
}

/** The metrics a starter's tab reads, in order, each once. */
export function starterMetrics(starter: Starter, ctx: StarterContext): string[] {
  const keys = starter.tab(ctx).modules.flatMap((m) => ("metrics" in m ? m.metrics : []));
  return [...new Set(keys)];
}

/** The template key of a brand's Dashboard report: a core starter, never a host template's. */
export const DASHBOARD_KEY = "dashboard";

/**
 * The key numbers a brand's Overview leads with, before its sources (`sourceModule`): what the
 * Dashboard's starter shows, and a portfolio of brands lines up (ADR 0062).
 */
export function dashboardNumbers(t: BrandType): Module {
  return {
    id: "dashboard-numbers",
    type: "kpis",
    metrics: headlineMetrics(t),
    spark: true,
    targets: true,
  };
}

/**
 * The Dashboard's starter: what a brand's Overview shows until someone edits it. Its headline
 * numbers with their trend and target, the headline metric over time beside spend by platform,
 * then the top campaigns by spend, in what ad platforms report by campaign, beside the running
 * targets. Not in the picker: each brand has one
 * Dashboard, made for it the first time anyone opens it.
 */
export function dashboardDefinition(ctx: StarterContext): ReportDefinition {
  const t = ctx.brandType;
  const headline = sells(t) ? "revenue" : "leads";
  // Only what ad platforms report campaign by campaign: store revenue and GA4 leads aren't split by
  // campaign, so the same columns serve every brand type.
  const byCampaign = ["spend", "clicks", "ctr", "cost_per_click"];
  const tab: StarterTab = {
    id: "dashboard",
    name: "Dashboard",
    modules: [
      dashboardNumbers(t),
      {
        id: "dashboard-trend",
        type: "chart",
        chart: "line",
        metrics: [headline],
        width: "two_thirds",
      },
      {
        id: "dashboard-spend",
        type: "chart",
        chart: "donut",
        title: "Spend by platform",
        breakdown: "platform",
        metrics: ["spend"],
        width: "third",
      },
      {
        id: "dashboard-campaigns",
        type: "table",
        title: "Top campaigns",
        rows: { breakdown: "campaign_name" },
        metrics: byCampaign,
        sort: { by: "spend", direction: "desc" },
        limit: 10,
        width: "two_thirds",
      },
      { id: "dashboard-targets", type: "targets", width: "third" },
    ],
  };
  return {
    version: DEFINITION_VERSION,
    controls: starterControls(),
    tabs: [sourceTab(tab, ctx.sources)],
  };
}
