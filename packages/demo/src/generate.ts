import { createHmac } from "node:crypto";
import { DEMO_TO, demand, eachDay, isPromoDay, localDate, zonedTimeToUtc } from "./calendar.ts";
import { semrushRows, type SemrushStreams } from "./semrush.ts";
import { youtubeRows, type YoutubeStreams } from "./youtube.ts";
import type { mappings } from "@backcast/warehouse";
import type { z } from "zod";
import {
  ga4Items,
  ga4Recuts,
  ga4UsersByPeriod,
  ga4UsersDay,
  splitConsistently,
  type CampaignRow,
  type DeviceRow,
  type EventRow,
  type ItemRow,
  type UsersRow,
  type Ga4Day,
  type LandingPageRow,
  type PageRow,
} from "./ga4.ts";
import {
  emptyAdDetail,
  googleAllConversions,
  googleDetail,
  metaDetail,
  reachRows,
  type ActionDay,
  type AdDetailStreams,
} from "./ads.ts";
import { drawPlace, PLACES } from "./places.ts";
import { money, rng } from "./random.ts";

/**
 * A fictional direct-to-consumer coffee roaster. Every name here is invented. Rows follow the shape
 * each connector stream lands, so the demo loads through the same path as real data.
 */
export const DEMO_BRAND = {
  name: "Fernhill Coffee Roasters (demo)",
  reportingTimeZone: "America/New_York",
  reportingCurrency: "USD",
} as const;

const TZ = DEMO_BRAND.reportingTimeZone;
const CURRENCY = DEMO_BRAND.reportingCurrency;
const AOV_CENTS = 4600;

// Ad rows take the shapes the warehouse's mappings accept, so the demo can't drift from them.
export type GoogleCampaignRow = z.infer<typeof mappings.campaignPerformanceDaily>;
export type GoogleActionRow = z.infer<typeof mappings.conversionActionDaily>;
export type MetaCampaignRow = z.infer<typeof mappings.campaignInsightsDaily>;
export type MetaActionRow = z.infer<typeof mappings.campaignActionsDaily>;

export type SearchDeviceRow = z.infer<typeof mappings.searchByDeviceDaily>;
export type SearchQueryRow = z.infer<typeof mappings.searchByQueryDaily>;
export type SessionRow = z.infer<typeof mappings.sessionsByChannelDaily>;
export type KeyEventRow = z.infer<typeof mappings.keyEventsDaily>;
export type GeoRow = z.infer<typeof mappings.geoDaily>;

export type EmailCampaignRow = z.infer<typeof mappings.campaignSendsDaily>;
export type EmailFlowRow = z.infer<typeof mappings.flowSendsDaily>;

export type OrderRow = z.infer<typeof mappings.orderRow>;
export type SaleRow = z.infer<typeof mappings.saleLine>;

export interface DemoDataset {
  brand: typeof DEMO_BRAND;
  streams: AdDetailStreams &
    YoutubeStreams &
    SemrushStreams & {
      "google-ads/campaign_performance_daily": GoogleCampaignRow[];
      "google-ads/conversion_action_daily": GoogleActionRow[];
      "meta-ads/campaign_insights_daily": MetaCampaignRow[];
      "meta-ads/campaign_actions_daily": MetaActionRow[];
      "gsc/search_by_device_daily": SearchDeviceRow[];
      "gsc/search_by_query_daily": SearchQueryRow[];
      "ga4/sessions_by_channel_daily": SessionRow[];
      "ga4/key_events_daily": KeyEventRow[];
      "ga4/geo_daily": GeoRow[];
      "ga4/campaign_daily": CampaignRow[];
      "ga4/device_daily": DeviceRow[];
      "ga4/landing_page_daily": LandingPageRow[];
      "ga4/page_daily": PageRow[];
      "ga4/events_daily": EventRow[];
      "ga4/items_daily": ItemRow[];
      "ga4/users_daily": UsersRow[];
      "ga4/users_weekly": UsersRow[];
      "ga4/users_monthly": UsersRow[];
      "klaviyo/campaign_performance_daily": EmailCampaignRow[];
      "klaviyo/flow_performance_daily": EmailFlowRow[];
      "shopify/orders": OrderRow[];
      "shopify/sales": SaleRow[];
    };
}

interface Campaign {
  id: string;
  name: string;
  /** Google's advertising channel type, or Meta's objective. */
  type: string;
  impressions: number;
  ctr: number;
  cpcCents?: number;
  cpmCents?: number;
  cvr: number;
}

const GOOGLE: Campaign[] = [
  {
    id: "g-101",
    name: "Search | Brand",
    type: "SEARCH",
    impressions: 900,
    ctr: 0.12,
    cpcCents: 45,
    cvr: 0.09,
  },
  {
    id: "g-102",
    name: "Search | Coffee beans",
    type: "SEARCH",
    impressions: 6000,
    ctr: 0.035,
    cpcCents: 135,
    cvr: 0.025,
  },
  {
    id: "g-103",
    name: "Performance Max | All products",
    type: "PERFORMANCE_MAX",
    impressions: 22000,
    ctr: 0.012,
    cpcCents: 80,
    cvr: 0.02,
  },
];

const META: Campaign[] = [
  {
    id: "m-201",
    name: "Prospecting | Subscriptions",
    type: "OUTCOME_SALES",
    impressions: 30000,
    ctr: 0.009,
    cpmCents: 1400,
    cvr: 0.026,
  },
  {
    id: "m-202",
    name: "Retargeting | Cart viewers",
    type: "OUTCOME_SALES",
    impressions: 8000,
    ctr: 0.015,
    cpmCents: 2200,
    cvr: 0.08,
  },
];

interface AdDay {
  impressions: number;
  clicks: number;
  spendCents: number;
  purchases: number;
  purchaseValueCents: number;
  addsToCart: number;
}

function adDay(stream: string, date: string, c: Campaign): AdDay {
  const r = rng(stream, c.id, date);
  const f = demand(date);
  const impressions = Math.round(r.jitter(c.impressions * f, 0.15));
  const clicks = Math.min(impressions, Math.round(r.jitter(impressions * c.ctr, 0.2)));
  const spendCents = Math.round(
    c.cpcCents
      ? r.jitter(clicks * c.cpcCents, 0.1)
      : r.jitter((impressions / 1000) * (c.cpmCents ?? 0), 0.1),
  );
  const purchases = Math.round(r.jitter(clicks * c.cvr * (isPromoDay(date) ? 1.3 : 1), 0.3));
  return {
    impressions,
    clicks,
    spendCents,
    purchases,
    purchaseValueCents: Math.round(purchases * r.jitter(AOV_CENTS, 0.15)),
    addsToCart: Math.round(r.jitter(purchases * 3 + clicks * 0.02, 0.25)),
  };
}

const GOOGLE_PURCHASE = "customers/5550001234/conversionActions/101";
const GOOGLE_ADD_TO_CART = "customers/5550001234/conversionActions/102";
// The same purchases imported from Google Analytics: a secondary action, as many accounts have, so
// the Conversions page shows Google's per-action counts running above its total.
const GOOGLE_GA4_PURCHASE = "customers/5550001234/conversionActions/103";
// A Meta custom conversion: a slice of the pixel's purchases (subscription orders).
const META_CUSTOM = "offsite_conversion.custom.120210000000001";

const CHANNELS: [
  channelGroup: string,
  source: string,
  medium: string,
  sessions: number,
  purchaseRate: number,
][] = [
  // GA4's default channel group, session source and medium; sessions on an ordinary day; purchases
  // per session.
  ["Organic Search", "google", "organic", 470, 0.018],
  ["Organic Search", "bing", "organic", 50, 0.018],
  ["Paid Search", "google", "cpc", 380, 0.024],
  ["Paid Social", "facebook", "paid", 250, 0.012],
  ["Paid Social", "instagram", "paid", 90, 0.012],
  ["Email", "klaviyo", "email", 210, 0.035],
  ["Direct", "(direct)", "(none)", 300, 0.028],
  ["Referral", "brewguide.example", "referral", 60, 0.015],
];

// Search Console: queries the demo reports by name, with their share of brand or non-brand
// impressions. The rest of non-brand folds into "(other)" past the cap, or is anonymized.
const BRAND_QUERIES: [string, number][] = [
  ["fernhill coffee", 0.7],
  ["fernhill coffee roasters", 0.3],
];
const TOP_QUERIES: [string, number][] = [
  ["coffee subscription", 0.06],
  ["light roast coffee beans", 0.05],
  ["best coffee beans", 0.04],
  ["ethiopian coffee beans", 0.03],
  ["fresh roasted coffee", 0.02],
];
// Klaviyo: the account's Placed Order metric, and the flows that send every day. Each flow sends
// to a share of the day's flow volume, by channel, with its own order rate.
const PLACED_ORDER = "DemoPO";
const FLOWS: [id: string, name: string, channel: string, share: number, orderRate: number][] = [
  ["demo-flow-welcome", "Welcome series", "email", 0.35, 0.004],
  ["demo-flow-cart", "Abandoned cart", "email", 0.3, 0.012],
  ["demo-flow-cart", "Abandoned cart", "sms", 0.05, 0.015],
  ["demo-flow-post-purchase", "Post-purchase", "email", 0.3, 0.003],
];

// The shop's catalog (ADR 0034): each product line sells one of these, drawn by its share.
const PRODUCTS: {
  id: string;
  title: string;
  variants: string[];
  vendor: string;
  type: string;
  sku: string;
  share: number;
}[] = [
  {
    id: "7100000001",
    title: "House Blend",
    variants: ["12 oz / Whole bean", "12 oz / Ground", "2 lb / Whole bean"],
    vendor: "Demo Roasters",
    type: "Coffee",
    sku: "HB",
    share: 0.34,
  },
  {
    id: "7100000002",
    title: "Single Origin Ethiopia",
    variants: ["12 oz / Whole bean", "12 oz / Ground"],
    vendor: "Demo Roasters",
    type: "Coffee",
    sku: "ETH",
    share: 0.22,
  },
  {
    id: "7100000003",
    title: "Decaf Colombia",
    variants: ["12 oz / Whole bean"],
    vendor: "Demo Roasters",
    type: "Coffee",
    sku: "DEC",
    share: 0.12,
  },
  {
    id: "7100000004",
    title: "Coffee Subscription",
    variants: ["Monthly", "Every two weeks"],
    vendor: "Demo Roasters",
    type: "Subscription",
    sku: "SUB",
    share: 0.18,
  },
  {
    id: "7100000005",
    title: "Pour-Over Kettle",
    variants: ["Matte black"],
    vendor: "Brewline",
    type: "Equipment",
    sku: "KTL",
    share: 0.08,
  },
  {
    id: "7100000006",
    title: "Ceramic Mug",
    variants: ["White", "Slate"],
    vendor: "Brewline",
    type: "Merch",
    sku: "MUG",
    share: 0.06,
  },
];

/** A product line's product, drawn on its own so the rest of the demo stays as it was. */
function drawProduct(r: ReturnType<typeof rng>) {
  let x = r.next();
  const p = PRODUCTS.find((q) => (x -= q.share) < 0) ?? PRODUCTS[0];
  if (!p) throw new Error("no products");
  const v = Math.floor(r.next() * p.variants.length);
  return {
    productId: p.id,
    productTitle: p.title,
    variantTitle: p.variants[v] ?? null,
    vendor: p.vendor,
    sku: `${p.sku}-${v + 1}`,
    productType: p.type,
  };
}

// Where orders come from (ADR 0034): the last visit before each online order, by share.
const VISITS: {
  share: number;
  source: string;
  referrer: string | null;
  utm: { source: string; medium: string; campaign: string } | null;
}[] = [
  {
    share: 0.22,
    source: "google",
    referrer: "www.google.com",
    utm: { source: "google", medium: "cpc", campaign: "Search | Brand" },
  },
  {
    share: 0.1,
    source: "google",
    referrer: "www.google.com",
    utm: { source: "google", medium: "cpc", campaign: "Performance Max | All products" },
  },
  {
    share: 0.14,
    source: "facebook",
    referrer: "l.facebook.com",
    utm: { source: "facebook", medium: "paid_social", campaign: "Prospecting | Subscriptions" },
  },
  {
    share: 0.16,
    source: "klaviyo",
    referrer: null,
    utm: { source: "klaviyo", medium: "email", campaign: "Newsletter" },
  },
  { share: 0.18, source: "google", referrer: "www.google.com", utm: null },
  { share: 0.2, source: "direct", referrer: null, utm: null },
];
const LANDING = ["/", "/products/house-blend", "/collections/coffee", "/pages/subscribe"];

/** An order's channel, code and last visit, drawn on its own so the rest stays as it was. */
function drawVisit(r: ReturnType<typeof rng>, orderIndex: number, promo: boolean) {
  const x = r.next();
  const salesChannel = x < 0.86 ? "Online Store" : x < 0.94 ? "Point of Sale" : "Shop";
  const code =
    promo && r.next() < 0.5 ? "FALL15" : orderIndex === 1 && r.next() < 0.15 ? "WELCOME10" : null;
  const none = {
    customerOrderIndex: null,
    customerType: null,
    landingPath: null,
    referringHost: null,
    visitSource: null,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    utmContent: null,
    utmTerm: null,
  };
  // A point-of-sale order has no online visit, so Shopify knows neither.
  if (salesChannel === "Point of Sale") return { ...none, salesChannel, discountCode: code };
  let y = r.next();
  const v = VISITS.find((q) => (y -= q.share) < 0) ?? VISITS[0];
  if (!v) throw new Error("no visits");
  return {
    ...none,
    customerOrderIndex: orderIndex,
    customerType: orderIndex === 1 ? ("new" as const) : ("returning" as const),
    salesChannel,
    discountCode: code,
    landingPath: LANDING[Math.floor(r.next() * LANDING.length)] ?? "/",
    referringHost: v.referrer,
    visitSource: v.source,
    utmSource: v.utm?.source ?? null,
    utmMedium: v.utm?.medium ?? null,
    utmCampaign: v.utm?.campaign ?? null,
  };
}

const DEVICES: [device: "MOBILE" | "DESKTOP" | "TABLET", share: number, positionShift: number][] = [
  ["MOBILE", 0.62, 0.9],
  ["DESKTOP", 0.35, -1.1],
  ["TABLET", 0.03, 0.4],
];

/** The keyed customer hash a Shopify connector stores, never the customer id itself. */
function customerKey(index: number): string {
  return createHmac("sha256", "backcast-demo").update(`customer-${index}`).digest("hex");
}

/** Builds the whole demo year. Identical on every run. */
export function generateDemo(): DemoDataset {
  const days = eachDay();
  const streams: DemoDataset["streams"] = {
    ...emptyAdDetail(),
    ...youtubeRows(days),
    ...semrushRows(days),
    "google-ads/campaign_performance_daily": [],
    "google-ads/conversion_action_daily": [],
    "meta-ads/campaign_insights_daily": [],
    "meta-ads/campaign_actions_daily": [],
    "gsc/search_by_device_daily": [],
    "gsc/search_by_query_daily": [],
    "ga4/sessions_by_channel_daily": [],
    "ga4/key_events_daily": [],
    "ga4/geo_daily": [],
    "ga4/campaign_daily": [],
    "ga4/device_daily": [],
    "ga4/landing_page_daily": [],
    "ga4/page_daily": [],
    "ga4/events_daily": [],
    "ga4/items_daily": [],
    "ga4/users_daily": [],
    "ga4/users_weekly": [],
    "ga4/users_monthly": [],
    "klaviyo/campaign_performance_daily": [],
    "klaviyo/flow_performance_daily": [],
    "shopify/orders": [],
    "shopify/sales": [],
  };
  let customersSeen = 0;
  // Each customer's orders so far, for the order index Shopify reports (ADR 0034).
  const ordersByCustomer = new Map<number, number>();
  let orderNumber = 1000;
  let saleNumber = 0;

  for (const date of days) {
    const f = demand(date);

    for (const c of GOOGLE) {
      const d = adDay("google", date, c);
      const actions: ActionDay[] = [
        {
          id: GOOGLE_PURCHASE,
          name: "Website purchase",
          category: "PURCHASE",
          conversions: d.purchases,
          valueCents: d.purchaseValueCents,
        },
        {
          id: GOOGLE_ADD_TO_CART,
          name: "Add to cart",
          category: "ADD_TO_CART",
          conversions: d.addsToCart,
          valueCents: 0,
        },
        {
          id: GOOGLE_GA4_PURCHASE,
          name: "Purchase (Google Analytics)",
          category: "PURCHASE",
          conversions: Math.round(d.purchases * 0.9),
          valueCents: Math.round(d.purchaseValueCents * 0.9),
        },
      ];
      // Purchases are the primary action, so they make up the campaign's conversions; adds to
      // cart are secondary and appear only in the conversion action breakdown and in all
      // conversions.
      const all = googleAllConversions(actions);
      const extra = rng("google-extra", c.id, date);
      streams["google-ads/campaign_performance_daily"].push({
        date,
        campaignId: c.id,
        campaignName: c.name,
        campaignStatus: "ENABLED",
        channelType: c.type,
        impressions: d.impressions,
        clicks: d.clicks,
        costMicros: String(d.spendCents * 10_000),
        conversions: String(d.purchases),
        conversionsValue: money(d.purchaseValueCents),
        allConversions: String(all.conversions),
        allConversionsValue: money(all.valueCents),
        viewThroughConversions: Math.round(d.purchases * extra.jitter(0.15, 0.5)),
        // Revenue from conversions with cart data: the purchases' value, before discounts.
        cartRevenueMicros: String(
          Math.round(d.purchaseValueCents * extra.jitter(1.05, 0.03)) * 10_000,
        ),
        currency: CURRENCY,
      });
      for (const a of actions) {
        streams["google-ads/conversion_action_daily"].push({
          date,
          campaignId: c.id,
          conversionActionId: a.id,
          conversionActionName: a.name,
          conversionActionCategory: a.category,
          conversions: String(a.conversions),
          conversionsValue: money(a.valueCents),
          currency: CURRENCY,
        });
      }
      googleDetail(streams, date, c, d, actions, CURRENCY);
    }
    for (const c of META) {
      const d = adDay("meta", date, c);
      const actions: ActionDay[] = (
        [
          ["omni_purchase", d.purchases, d.purchaseValueCents],
          ["omni_add_to_cart", d.addsToCart, 0],
          // Meta reports the pixel's view of the same purchases, and a custom conversion sliced
          // from them, beside its deduplicated total.
          [
            "offsite_conversion.fb_pixel_purchase",
            Math.round(d.purchases * 0.95),
            Math.round(d.purchaseValueCents * 0.95),
          ],
          [META_CUSTOM, Math.round(d.purchases * 0.4), Math.round(d.purchaseValueCents * 0.4)],
        ] as const
      ).map(([id, conversions, valueCents]) => ({
        id,
        name: id,
        category: "",
        conversions,
        valueCents,
      }));
      // The campaign's video counts are its video ads'.
      const video = metaDetail(streams, date, c.id, d, actions, CURRENCY);
      streams["meta-ads/campaign_insights_daily"].push({
        date,
        campaignId: c.id,
        campaignName: c.name,
        objective: c.type,
        impressions: d.impressions,
        clicks: d.clicks,
        spend: money(d.spendCents),
        ...video,
        currency: CURRENCY,
      });
      for (const a of actions) {
        streams["meta-ads/campaign_actions_daily"].push({
          date,
          campaignId: c.id,
          actionType: a.id,
          conversions: String(a.conversions),
          conversionsValue: money(a.valueCents),
          currency: CURRENCY,
        });
      }
    }

    const s = rng("gsc", date);
    const brand = Math.round(s.jitter(1500 * f, 0.12));
    const nonBrand = Math.round(s.jitter(38000 * f, 0.12));
    const brandCtr = s.jitter(0.45, 0.1);
    const nonBrandCtr = s.jitter(0.011, 0.15);
    const nonBrandPosition = s.jitter(18.5, 0.08);
    for (const [device, share, shift] of DEVICES) {
      const b = Math.round(brand * share);
      const n = Math.round(nonBrand * share);
      const impressions = b + n;
      // Average position across brand (near the top) and non-brand impressions.
      const position =
        impressions === 0 ? 0 : (b * 1.2 + n * (nonBrandPosition + shift)) / impressions;
      streams["gsc/search_by_device_daily"].push({
        date,
        device,
        clicks: Math.round(b * brandCtr + n * nonBrandCtr),
        impressions,
        position: Math.max(1, position).toFixed(1),
      });
    }
    const queries: (readonly [
      kind: "query" | "other",
      query: string,
      impressions: number,
      ctr: number,
      position: number,
    ])[] = [
      ...BRAND_QUERIES.map(([q, share]) => ["query", q, brand * share, brandCtr, 1.2] as const),
      ...TOP_QUERIES.map(
        ([q, share], i) => ["query", q, nonBrand * share, nonBrandCtr * 2, 6 + i * 2] as const,
      ),
      ["other", "(other)", nonBrand * 0.45, nonBrandCtr * 0.8, nonBrandPosition + 4],
    ];
    for (const [kind, query, rawImpressions, ctr, position] of queries) {
      const impressions = Math.round(s.jitter(rawImpressions, 0.1));
      streams["gsc/search_by_query_daily"].push({
        date,
        kind,
        query,
        clicks: Math.round(impressions * ctr),
        impressions,
        position: s.jitter(position, 0.05).toFixed(1),
      });
    }

    const g = rng("ga4", date);
    const keyEventsByGroup = new Map<string, { purchase: number; sign_up: number }>();
    const byGroup = new Map<string, number[]>(); // channel group -> measures, summed
    const base: { channelGroup: string; source: string; medium: string; day: Ga4Day }[] = [];
    for (const [channelGroup, source, medium, sessions, rate] of CHANNELS) {
      const n = Math.round(g.jitter(sessions * f, 0.15));
      const engaged = Math.round(n * g.jitter(0.58, 0.1));
      const purchases = Math.round(g.jitter(n * rate, 0.25));
      const signUps = Math.round(g.jitter(n * 0.004, 0.4));
      const totals = keyEventsByGroup.get(channelGroup) ?? { purchase: 0, sign_up: 0 };
      totals.purchase += purchases;
      totals.sign_up += signUps;
      keyEventsByGroup.set(channelGroup, totals);
      const views = Math.round(n * g.jitter(3.2, 0.1));
      const revenueCents = Math.round(purchases * g.jitter(AOV_CENTS, 0.12));
      const seconds = Math.round(engaged * g.jitter(75, 0.15));
      // The funnel above the purchase: carts about four times the purchases, checkouts about twice.
      // Its own generator, so the sessions and orders above draw what they always have.
      const fx = rng("ga4-funnel", date, source, medium);
      const checkouts = purchases + Math.round(fx.jitter(purchases * 0.9 + n * 0.004, 0.3));
      const addToCarts = checkouts + Math.round(fx.jitter(purchases * 2.2 + n * 0.01, 0.3));
      const events: Record<string, number> = {
        page_view: views,
        session_start: n,
        user_engagement: engaged * 2,
        scroll: Math.round(views * fx.jitter(0.35, 0.15)),
        view_item: Math.round(n * fx.jitter(0.6, 0.15)),
        add_to_cart: addToCarts,
        begin_checkout: checkouts,
        purchase: purchases,
        sign_up: signUps,
      };
      const day: Ga4Day = {
        sessions: n,
        engagedSessions: engaged,
        screenPageViews: views,
        keyEvents: purchases + signUps,
        totalRevenueCents: revenueCents,
        userEngagementSeconds: seconds,
        newUsers: Math.round(n * fx.jitter(0.42, 0.1)),
        eventCount: Object.values(events).reduce((a, b) => a + b, 0),
        addToCarts,
        checkouts,
        purchases,
        purchaseRevenueCents: revenueCents,
        events,
      };
      base.push({ channelGroup, source, medium, day });
      streams["ga4/sessions_by_channel_daily"].push({
        date,
        channelGroup,
        source,
        medium,
        sessions: n,
        engagedSessions: engaged,
        screenPageViews: views,
        keyEvents: String(day.keyEvents),
        totalRevenue: money(revenueCents),
        userEngagementSeconds: seconds,
        newUsers: day.newUsers,
        eventCount: day.eventCount,
        addToCarts,
        checkouts,
        purchases,
        purchaseRevenue: money(revenueCents),
        // The value the purchase events carry: their revenue.
        eventValue: money(revenueCents),
        currency: CURRENCY,
      });
      const sums = byGroup.get(channelGroup) ?? Array<number>(12).fill(0);
      [
        n,
        engaged,
        views,
        day.keyEvents,
        revenueCents,
        seconds,
        day.newUsers,
        day.eventCount,
        addToCarts,
        checkouts,
        purchases,
        revenueCents,
      ].forEach((v, i) => {
        sums[i] = (sums[i] ?? 0) + v;
      });
      byGroup.set(channelGroup, sums);
    }
    // The same sessions by place: each channel group's day split across the places by weight,
    // every measure on the same shares, so the re-cut adds up to the totals.
    for (const [channelGroup, sums] of byGroup) {
      const [
        sessions = 0,
        engagedSessions = 0,
        screenPageViews = 0,
        keyEvents = 0,
        totalRevenueCents = 0,
        userEngagementSeconds = 0,
        newUsers = 0,
        eventCount = 0,
        addToCarts = 0,
        checkouts = 0,
        purchases = 0,
        purchaseRevenueCents = 0,
      ] = sums;
      const r = rng("ga4-geo", date, channelGroup);
      const parts = splitConsistently(
        {
          sessions,
          engagedSessions,
          screenPageViews,
          keyEvents,
          totalRevenueCents,
          userEngagementSeconds,
          newUsers,
          eventCount,
          addToCarts,
          checkouts,
          purchases,
          purchaseRevenueCents,
        },
        PLACES.map((p) => r.jitter(p.weight, 0.3)),
      );
      PLACES.forEach((p, i) => {
        const m = parts[i];
        if (!m || Object.values(m).every((v) => v === 0)) return;
        streams["ga4/geo_daily"].push({
          date,
          countryId: p.countryCode,
          // GA4 names a UK visitor's nation, where Shopify has no province.
          region: p.region ?? "England",
          channelGroup,
          sessions: m.sessions,
          engagedSessions: m.engagedSessions,
          screenPageViews: m.screenPageViews,
          keyEvents: String(m.keyEvents),
          totalRevenue: money(m.totalRevenueCents),
          userEngagementSeconds: m.userEngagementSeconds,
          newUsers: m.newUsers,
          eventCount: m.eventCount,
          addToCarts: m.addToCarts,
          checkouts: m.checkouts,
          purchases: m.purchases,
          purchaseRevenue: money(m.purchaseRevenueCents),
          currency: CURRENCY,
        });
      });
    }
    const recuts = ga4Recuts(date, base, CURRENCY);
    streams["ga4/campaign_daily"].push(...recuts.campaign);
    streams["ga4/device_daily"].push(...recuts.device);
    streams["ga4/landing_page_daily"].push(...recuts.landing);
    streams["ga4/page_daily"].push(...recuts.page);
    streams["ga4/events_daily"].push(...recuts.events);
    const site = { views: 0, addToCarts: 0, checkouts: 0, purchases: 0, revenueCents: 0 };
    for (const { day } of base) {
      site.views += day.events.view_item ?? 0;
      site.addToCarts += day.addToCarts;
      site.checkouts += day.checkouts;
      site.purchases += day.purchases;
      site.revenueCents += day.purchaseRevenueCents;
    }
    streams["ga4/items_daily"].push(...ga4Items(date, site, CURRENCY));
    streams["ga4/users_daily"].push(
      ...ga4UsersDay(
        date,
        [...byGroup].map(([channelGroup, sums]) => ({
          channelGroup,
          sessions: sums[0] ?? 0,
          newUsers: sums[6] ?? 0,
        })),
      ),
    );
    for (const [channelGroup, totals] of keyEventsByGroup) {
      for (const eventName of ["purchase", "sign_up"] as const) {
        if (totals[eventName] === 0) continue;
        streams["ga4/key_events_daily"].push({
          date,
          channelGroup,
          eventName,
          keyEvents: String(totals[eventName]),
        });
      }
    }

    const k = rng("klaviyo", date);
    const send = (recipients: number, orderRate: number, sms: boolean) => {
      const delivered = Math.round(recipients * k.jitter(sms ? 0.97 : 0.985, 0.005));
      const opens = sms ? 0 : Math.round(delivered * k.jitter(0.42, 0.1));
      const clicks = Math.round((sms ? delivered : opens) * k.jitter(sms ? 0.06 : 0.05, 0.2));
      const conversions = Math.round(k.jitter(delivered * orderRate, 0.3));
      return {
        date,
        sendChannel: sms ? "sms" : "email",
        recipients,
        delivered,
        bounced: recipients - delivered,
        opens,
        clicks,
        unsubscribes: Math.round(delivered * k.jitter(0.0018, 0.4)),
        conversionMetricId: PLACED_ORDER,
        conversions,
        conversionValue: money(Math.round(conversions * k.jitter(AOV_CENTS, 0.15))),
        currency: CURRENCY,
      };
    };
    // Campaigns go out on Tuesdays, Thursdays and promotion days; promotions also go by SMS.
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 2 || weekday === 4 || isPromoDay(date)) {
      const promo = isPromoDay(date);
      const campaign = {
        campaignId: `demo-campaign-${date}`,
        campaignName: `${promo ? "Promotion" : "Newsletter"} ${date}`,
      };
      streams["klaviyo/campaign_performance_daily"].push({
        ...send(Math.round(k.jitter(24400, 0.05)), promo ? 0.002 : 0.0012, false),
        ...campaign,
      });
      if (promo) {
        streams["klaviyo/campaign_performance_daily"].push({
          ...send(Math.round(k.jitter(6100, 0.05)), 0.003, true),
          ...campaign,
        });
      }
    }
    const flowVolume = k.jitter(1830 * f, 0.1);
    for (const [flowId, flowName, channel, share, rate] of FLOWS) {
      streams["klaviyo/flow_performance_daily"].push({
        ...send(Math.round(flowVolume * share), rate, channel === "sms"),
        flowId,
        flowName,
      });
    }

    const o = rng("shopify", date);
    const count = Math.round(o.jitter(62 * f, 0.15));
    const placed: { instant: Date; customer: number }[] = [];
    for (let i = 0; i < count; i++) {
      // New customers get the next index; returning ones are drawn from those seen before.
      const returning = o.next() < 0.36 && customersSeen > 0;
      const customer = returning ? Math.floor(o.next() * customersSeen) : customersSeen++;
      // Most orders come in the evening, local time.
      const minute = Math.min(
        1439,
        Math.floor(o.next() < 0.6 ? 17 * 60 + o.next() * 300 : o.next() * 1440),
      );
      placed.push({ instant: zonedTimeToUtc(date, minute, TZ), customer });
    }
    placed.sort((a, b) => a.instant.getTime() - b.instant.getTime());
    for (const { instant, customer } of placed) {
      const orderId = `gid://shopify/Order/${++orderNumber}`;
      const processedAt = instant.toISOString();
      const { countryCode, regionCode, region } = drawPlace(rng("shopify-place", orderId));
      const place = { countryCode, regionCode, region };
      const orderIndex = (ordersByCustomer.get(customer) ?? 0) + 1;
      ordersByCustomer.set(customer, orderIndex);
      const visit = drawVisit(rng("shopify-visit", orderId), orderIndex, isPromoDay(date));
      streams["shopify/orders"].push({
        date: localDate(instant, TZ),
        orderId,
        processedAt,
        cancelledAt: null,
        sourceName: "web",
        customerKey: customerKey(customer),
        test: false,
        currency: CURRENCY,
        ...place,
        ...visit,
      });
      const sale = (
        at: Date,
        actionType: "ORDER" | "RETURN",
        lineType: "PRODUCT" | "SHIPPING",
        quantity: number | null,
        cents: { amount: number; discount: number; tax: number },
        product: ReturnType<typeof drawProduct> | null = null,
      ) =>
        streams["shopify/sales"].push({
          date: localDate(at, TZ),
          saleId: `gid://shopify/Sale/${++saleNumber}`,
          orderId,
          happenedAt: at.toISOString(),
          actionType,
          lineType,
          quantity,
          totalAmount: money(cents.amount),
          totalDiscountBeforeTaxes: money(cents.discount),
          totalTax: money(cents.tax),
          test: false,
          currency: CURRENCY,
          ...place,
          ...visit,
          customerKey: customerKey(customer),
          productId: product?.productId ?? null,
          productTitle: product?.productTitle ?? null,
          variantTitle: product?.variantTitle ?? null,
          vendor: product?.vendor ?? null,
          sku: product?.sku ?? null,
          productType: product?.productType ?? null,
        });
      // Each product line: its price less any promotion discount, plus 6% tax.
      const lines = Array.from({ length: o.int(1, 4) }, () => {
        const gross = Math.round(o.jitter(2200, 0.35));
        const discount = isPromoDay(date) ? Math.round(gross * 0.15) : 0;
        const tax = Math.round((gross - discount) * 0.06);
        return { amount: gross - discount + tax, discount, tax };
      });
      const products = lines.map((_, n) => drawProduct(rng("shopify-product", `${orderId}/${n}`)));
      lines.forEach((line, n) => sale(instant, "ORDER", "PRODUCT", 1, line, products[n]));
      const merchandise = lines.reduce((n, l) => n + l.amount - l.tax, 0);
      sale(instant, "ORDER", "SHIPPING", null, {
        amount: merchandise >= 4000 ? 0 : 595,
        discount: 0,
        tax: 0,
      });
      // About one order in 25 returns its first line, one to three weeks later, if that is still
      // inside the demo year.
      const first = lines[0];
      if (first && o.next() < 0.04) {
        const at = new Date(instant.getTime() + o.int(7, 21) * 86_400_000);
        if (localDate(at, TZ) <= DEMO_TO) {
          sale(
            at,
            "RETURN",
            "PRODUCT",
            -1,
            {
              amount: -first.amount,
              discount: -first.discount,
              tax: -first.tax,
            },
            products[0],
          );
        }
      }
    }
  }
  streams["shopify/sales"].sort((a, b) => a.happenedAt.localeCompare(b.happenedAt));
  streams["ga4/users_weekly"].push(...ga4UsersByPeriod(streams["ga4/users_daily"], "week"));
  streams["ga4/users_monthly"].push(...ga4UsersByPeriod(streams["ga4/users_daily"], "month"));
  // Reach per week and month (ADR 0035), from each platform's campaign days.
  const google = streams["google-ads/campaign_performance_daily"];
  const meta = streams["meta-ads/campaign_insights_daily"];
  streams["google-ads/reach_weekly"].push(...reachRows("google", google, "week"));
  streams["google-ads/reach_monthly"].push(...reachRows("google", google, "month"));
  streams["meta-ads/reach_weekly"].push(...reachRows("meta", meta, "week"));
  streams["meta-ads/reach_monthly"].push(...reachRows("meta", meta, "month"));
  return { brand: DEMO_BRAND, streams };
}
