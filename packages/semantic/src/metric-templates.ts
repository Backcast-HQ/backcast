/**
 * Metric templates (ADR 0045, amended at build): a list of common metrics a person opens on the
 * Fields page and picks from. Picking one saves the team's own ordinary custom metric, stored as its
 * formula like any other, checked by `checkCustomMetric` as the builder's are: nothing links it back
 * to the template, and the team renames, edits or archives it as its own. Backcast never adds,
 * offers or applies a template on its own.
 *
 * Each template is one variant per data source, named by it: "ROAS (Shopify sales)" divides
 * Shopify's sales by ad spend, "ROAS (GA4 sales)" GA4's purchase revenue. A variant reads only
 * catalog metrics with their sources, so it can never make what a person couldn't build by hand.
 * Ad spend (and clicks, impressions) is each ad platform's, added up over the platforms the person
 * ticks; a ratio is a ratio of those sums, never an average.
 */
import {
  MAX_METRIC_NODES,
  metricNodes,
  type CustomMetricInput,
  type CustomMetricUnit,
  type MetricNode,
} from "@backcast/core";
import { connections, type ScopedTx } from "@backcast/db";
import { eq } from "drizzle-orm";
import { checkSourcedTree } from "./custom-metrics.ts";
import { metricSources, parseSourcedKey } from "./sources.ts";

/** The Fields page's groups of templates, in order. */
export const METRIC_TEMPLATE_GROUPS = ["paid", "store", "email", "sms"] as const;
export type MetricTemplateGroup = (typeof METRIC_TEMPLATE_GROUPS)[number];

/**
 * One side of a template's formula: sourced keys added together (`revenue@shopify`), or one
 * catalog input (`spend`) of each ad platform the person ticks, added together.
 */
export type TemplateTerm = { keys: readonly string[] } | { platforms: string };

export interface MetricTemplate {
  /** Also the key it's saved by, unless the person changes it. */
  id: string;
  group: MetricTemplateGroup;
  /** Names the variant by its source: "ROAS (Shopify sales)". */
  label: string;
  /** The formula in words. */
  description: string;
  unit: CustomMetricUnit;
  direction: "up" | "down" | "neutral";
  numerator: TemplateTerm;
  /** None for a total: the numerator alone, over two or more platforms. */
  denominator?: TemplateTerm;
  /** Applied after dividing: 100 for a percent, 1000 per thousand. */
  times?: number;
}

const keys = (...k: string[]): TemplateTerm => ({ keys: k });
const platforms = (input: string): TemplateTerm => ({ platforms: input });
const spend = platforms("spend");

/** Every template, by group, in the order the Fields page lists them. */
export const METRIC_TEMPLATES: readonly MetricTemplate[] = [
  // Paid.
  {
    id: "roas_shopify",
    group: "paid",
    label: "ROAS (Shopify sales)",
    description: "Shopify net sales ÷ ad spend",
    unit: "ratio",
    direction: "up",
    numerator: keys("revenue@shopify"),
    denominator: spend,
  },
  {
    id: "roas_ga4",
    group: "paid",
    label: "ROAS (GA4 sales)",
    description: "GA4 purchase revenue ÷ ad spend",
    unit: "ratio",
    direction: "up",
    numerator: keys("web_purchase_revenue@ga4"),
    denominator: spend,
  },
  {
    id: "mer_shopify",
    group: "paid",
    label: "MER (Shopify total sales)",
    description: "Shopify total sales ÷ ad spend",
    unit: "ratio",
    direction: "up",
    numerator: keys("total_sales@shopify"),
    denominator: spend,
  },
  {
    id: "mer_ga4",
    group: "paid",
    label: "MER (GA4 total revenue)",
    description: "GA4 total revenue ÷ ad spend",
    unit: "ratio",
    direction: "up",
    numerator: keys("web_total_revenue@ga4"),
    denominator: spend,
  },
  {
    id: "cac_shopify",
    group: "paid",
    label: "CAC (Shopify new customers)",
    description: "Ad spend ÷ Shopify new customer orders",
    unit: "currency",
    direction: "down",
    numerator: spend,
    denominator: keys("new_customer_orders@shopify"),
  },
  {
    id: "cac_ga4",
    group: "paid",
    label: "CAC (GA4 new users)",
    description: "Ad spend ÷ GA4 new users",
    unit: "currency",
    direction: "down",
    numerator: spend,
    denominator: keys("new_users@ga4"),
  },
  {
    id: "cpa_shopify",
    group: "paid",
    label: "CPA (Shopify orders)",
    description: "Ad spend ÷ Shopify orders",
    unit: "currency",
    direction: "down",
    numerator: spend,
    denominator: keys("orders@shopify"),
  },
  {
    id: "cpa_ga4",
    group: "paid",
    label: "CPA (GA4 purchases)",
    description: "Ad spend ÷ GA4 purchases",
    unit: "currency",
    direction: "down",
    numerator: spend,
    denominator: keys("web_purchases@ga4"),
  },
  {
    id: "cpc_ad_platforms",
    group: "paid",
    label: "CPC (ad platforms)",
    description: "Ad spend ÷ ad clicks",
    unit: "currency",
    direction: "down",
    numerator: spend,
    denominator: platforms("clicks"),
  },
  {
    id: "cpm_ad_platforms",
    group: "paid",
    label: "CPM (ad platforms)",
    description: "Ad spend ÷ ad impressions × 1,000",
    unit: "currency",
    direction: "down",
    numerator: spend,
    denominator: platforms("impressions"),
    times: 1000,
  },
  {
    id: "ctr_ad_platforms",
    group: "paid",
    label: "CTR (ad platforms)",
    description: "Ad clicks ÷ ad impressions × 100",
    unit: "percent",
    direction: "up",
    numerator: platforms("clicks"),
    denominator: platforms("impressions"),
    times: 100,
  },
  {
    id: "cost_per_lead_ga4",
    group: "paid",
    label: "Cost per lead (GA4 leads)",
    description: "Ad spend ÷ GA4 leads",
    unit: "currency",
    direction: "down",
    numerator: spend,
    denominator: keys("leads@ga4"),
  },
  {
    id: "cost_per_lead_hubspot",
    group: "paid",
    label: "Cost per lead (HubSpot new contacts)",
    description: "Ad spend ÷ HubSpot new contacts",
    unit: "currency",
    direction: "down",
    numerator: spend,
    denominator: keys("crm_contacts@hubspot"),
  },
  {
    id: "total_ad_spend",
    group: "paid",
    label: "Total ad spend (ad platforms)",
    description: "Each ticked ad platform's spend, added up",
    unit: "currency",
    direction: "neutral",
    numerator: spend,
  },
  // Store.
  {
    id: "aov_shopify",
    group: "store",
    label: "AOV (Shopify)",
    description: "Shopify net sales ÷ Shopify orders",
    unit: "currency",
    direction: "up",
    numerator: keys("revenue@shopify"),
    denominator: keys("orders@shopify"),
  },
  {
    id: "aov_ga4",
    group: "store",
    label: "AOV (GA4)",
    description: "GA4 purchase revenue ÷ GA4 purchases",
    unit: "currency",
    direction: "up",
    numerator: keys("web_purchase_revenue@ga4"),
    denominator: keys("web_purchases@ga4"),
  },
  {
    id: "new_customer_revenue_share_shopify",
    group: "store",
    label: "New customer revenue share (Shopify)",
    description: "Shopify new customer revenue ÷ (new + returning customer revenue) × 100",
    unit: "percent",
    direction: "neutral",
    numerator: keys("new_customer_revenue@shopify"),
    denominator: keys("new_customer_revenue@shopify", "returning_customer_revenue@shopify"),
    times: 100,
  },
  {
    id: "returning_customer_rate_shopify",
    group: "store",
    label: "Returning customer rate (Shopify)",
    description: "Shopify returning customer orders ÷ (new + returning customer orders) × 100",
    unit: "percent",
    direction: "up",
    numerator: keys("returning_customer_orders@shopify"),
    denominator: keys("new_customer_orders@shopify", "returning_customer_orders@shopify"),
    times: 100,
  },
  {
    id: "returning_user_rate_ga4",
    group: "store",
    label: "Returning customer rate (GA4 returning users)",
    description: "GA4 returning users ÷ GA4 total users × 100",
    unit: "percent",
    direction: "up",
    numerator: keys("web_returning_users@ga4"),
    denominator: keys("web_total_users@ga4"),
    times: 100,
  },
  {
    id: "revenue_per_session_shopify",
    group: "store",
    label: "Revenue per session (Shopify sales)",
    description: "Shopify net sales ÷ GA4 sessions",
    unit: "currency",
    direction: "up",
    numerator: keys("revenue@shopify"),
    denominator: keys("sessions@ga4"),
  },
  {
    id: "revenue_per_session_ga4",
    group: "store",
    label: "Revenue per session (GA4 sales)",
    description: "GA4 purchase revenue ÷ GA4 sessions",
    unit: "currency",
    direction: "up",
    numerator: keys("web_purchase_revenue@ga4"),
    denominator: keys("sessions@ga4"),
  },
  {
    id: "conversion_rate_shopify",
    group: "store",
    label: "Conversion rate (Shopify orders)",
    description: "Shopify orders ÷ GA4 sessions × 100",
    unit: "percent",
    direction: "up",
    numerator: keys("orders@shopify"),
    denominator: keys("sessions@ga4"),
    times: 100,
  },
  {
    id: "conversion_rate_ga4",
    group: "store",
    label: "Conversion rate (GA4 purchases)",
    description: "GA4 purchases ÷ GA4 sessions × 100",
    unit: "percent",
    direction: "up",
    numerator: keys("web_purchases@ga4"),
    denominator: keys("sessions@ga4"),
    times: 100,
  },
  // One source's own (ADR 0048, question 3): Recharge's revenue per charge. The subscription share
  // of Shopify's revenue reads two sources, so it's built on request, never offered.
  {
    id: "revenue_per_charge_recharge",
    group: "store",
    label: "Revenue per charge (Recharge)",
    description: "Recharge subscription revenue ÷ subscription charges",
    unit: "currency",
    direction: "up",
    numerator: keys("subscription_revenue@recharge"),
    denominator: keys("subscription_charges@recharge"),
  },
  // Email.
  {
    id: "revenue_per_recipient_klaviyo",
    group: "email",
    label: "Revenue per recipient (Klaviyo)",
    description: "Klaviyo conversion value ÷ emails delivered",
    unit: "currency",
    direction: "up",
    numerator: keys("email_conversion_value@klaviyo"),
    denominator: keys("delivered@klaviyo"),
  },
  {
    id: "click_rate_klaviyo",
    group: "email",
    label: "Click rate (Klaviyo)",
    description: "Klaviyo email clicks ÷ emails delivered × 100",
    unit: "percent",
    direction: "up",
    numerator: keys("email_clicks@klaviyo"),
    denominator: keys("delivered@klaviyo"),
    times: 100,
  },
  {
    id: "placed_order_rate_klaviyo",
    group: "email",
    label: "Placed order rate (Klaviyo)",
    description: "Klaviyo conversions ÷ emails delivered × 100",
    unit: "percent",
    direction: "up",
    numerator: keys("email_conversions@klaviyo"),
    denominator: keys("delivered@klaviyo"),
    times: 100,
  },
  // SMS (ADR 0058): each platform's texts over its own texts delivered, never added to email.
  ...(["klaviyo", "omnisend"] as const).flatMap((source): MetricTemplate[] => {
    const name = source === "klaviyo" ? "Klaviyo" : "Omnisend";
    return [
      {
        id: `revenue_per_sms_${source}`,
        group: "sms",
        label: `Revenue per SMS delivered (${name})`,
        description: `${name} SMS conversion value ÷ SMS delivered`,
        unit: "currency",
        direction: "up",
        numerator: keys(`sms_conversion_value@${source}`),
        denominator: keys(`sms_delivered@${source}`),
      },
      {
        id: `sms_placed_order_rate_${source}`,
        group: "sms",
        label: `SMS placed order rate (${name})`,
        description: `${name} SMS conversions ÷ SMS delivered × 100`,
        unit: "percent",
        direction: "up",
        numerator: keys(`sms_conversions@${source}`),
        denominator: keys(`sms_delivered@${source}`),
        times: 100,
      },
    ];
  }),
];

export function metricTemplate(id: string): MetricTemplate | undefined {
  return METRIC_TEMPLATES.find((t) => t.id === id);
}

const terms = (t: MetricTemplate): TemplateTerm[] =>
  t.denominator ? [t.numerator, t.denominator] : [t.numerator];

/** The catalog inputs a template reads from each ticked ad platform (`spend`, `clicks`). */
function platformInputs(t: MetricTemplate): string[] {
  return [...new Set(terms(t).flatMap((term) => ("platforms" in term ? [term.platforms] : [])))];
}

/** The sources a template reads whatever is ticked: Shopify, GA4, Klaviyo. */
export function templateSources(t: MetricTemplate): string[] {
  const sources = terms(t).flatMap((term) =>
    "keys" in term ? term.keys.map((k) => parseSourcedKey(k)?.source ?? k) : [],
  );
  return [...new Set(sources)].sort();
}

/**
 * The ad platforms a template can add up: those whose sources answer every input it reads per
 * platform (spend and clicks for CPC), sorted. Empty for one that reads no ad platform.
 */
export function templatePlatforms(t: MetricTemplate): string[] {
  const inputs = platformInputs(t);
  if (inputs.length === 0) return [];
  const [first = [], ...rest] = inputs.map((i) => metricSources(i) ?? []);
  return first.filter((p) => rest.every((s) => s.includes(p))).sort();
}

/** The fewest ad platforms a template adds: two for a total, which is otherwise one metric. */
export const minPlatforms = (t: MetricTemplate): number =>
  platformInputs(t).length === 0 ? 0 : t.denominator ? 1 : 2;

/** A template as a brand can use it: what it lacks, and the ad platforms it can tick. */
export interface TemplateFit {
  template: MetricTemplate;
  /** Sources it reads that the brand has no connection of, sorted. */
  missing: string[];
  /** How many more ad platforms the brand needs to connect: 0 when it has enough. */
  missingPlatforms: number;
  /** The brand's ad platforms it can add up, sorted: each shown ticked until the person unticks it. */
  platforms: string[];
}

/** How each template fits a brand that has connections of `providers`. */
export function fitTemplates(providers: readonly string[]): TemplateFit[] {
  return METRIC_TEMPLATES.map((template) => {
    const platforms = templatePlatforms(template).filter((p) => providers.includes(p));
    return {
      template,
      missing: templateSources(template).filter((s) => !providers.includes(s)),
      missingPlatforms: Math.max(0, minPlatforms(template) - platforms.length),
      platforms,
    };
  });
}

/** Each template's fit for the brand: by its connections, as `checkCustomMetric` reads them. */
export async function brandMetricTemplates(tx: ScopedTx, brandId: string): Promise<TemplateFit[]> {
  const own = await tx
    .select({ provider: connections.provider })
    .from(connections)
    .where(eq(connections.brandId, brandId));
  return fitTemplates([...new Set(own.map((c) => c.provider))]);
}

const metric = (key: string): MetricNode => ({ kind: "metric", key });

/** Nodes added together, left to right. */
function added(nodes: MetricNode[]): MetricNode {
  const [first, ...rest] = nodes;
  if (!first) throw new Error("nothing to add");
  return rest.reduce<MetricNode>(
    (left, right) => ({ kind: "calculated", op: "add", left, right }),
    first,
  );
}

function termNode(term: TemplateTerm, ticked: readonly string[]): MetricNode {
  return added(
    "keys" in term ? term.keys.map(metric) : ticked.map((p) => metric(`${term.platforms}@${p}`)),
  );
}

/**
 * The custom metric a template saves as, with the ad platforms ticked, or why it can't: a platform
 * it can't add up, too few, too many for one metric's steps, or a tree the checks refuse. `label`
 * and `key` are the person's, the template's by default. Whether the brand has its sources is the save's check.
 */
export function templateMetric(
  t: MetricTemplate,
  ticked: readonly string[],
  named: { label?: string; key?: string } = {},
): { metric: CustomMetricInput } | { problem: string } {
  const can = templatePlatforms(t);
  const chosen = can.filter((p) => ticked.includes(p));
  const odd = ticked.find((p) => !can.includes(p));
  if (odd) return { problem: `${t.label} can't add up ${odd}` };
  if (chosen.length < minPlatforms(t)) {
    return {
      problem:
        minPlatforms(t) > 1
          ? "Tick at least two ad platforms: one platform's spend is already a metric"
          : "Tick at least one ad platform",
    };
  }
  const top = t.denominator
    ? ({
        kind: "calculated",
        op: "divide",
        left: termNode(t.numerator, chosen),
        right: termNode(t.denominator, chosen),
      } as const)
    : termNode(t.numerator, chosen);
  const definition: MetricNode = t.times
    ? { kind: "calculated", op: "multiply", left: top, right: { kind: "number", value: t.times } }
    : top;
  // Each platform adds a step to both sides, so a rate over every ad platform can outgrow one
  // metric's limit (ADR 0044).
  if (metricNodes(definition).length > MAX_METRIC_NODES) {
    return {
      problem: `Too many ad platforms for one metric: tick fewer, or build part of it as its own metric (at most ${MAX_METRIC_NODES} steps)`,
    };
  }
  const metricInput: CustomMetricInput = {
    key: named.key ?? t.id,
    label: named.label ?? t.label,
    unit: t.unit,
    direction: t.direction,
    definition,
  };
  const checked = checkSourcedTree(metricInput);
  return "problem" in checked ? checked : { metric: metricInput };
}
