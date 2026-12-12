// The demo's GA4 re-cuts (ADR 0033): each channel's day split by campaign, by device and new
// versus returning, by landing page, by page and by event, every measure on the same shares so
// each re-cut adds up to the base report exactly. Every page, product and campaign is invented.
import type { mappings } from "@backcast/warehouse";
import type { z } from "zod";
import { money, rng, type Rng } from "./random.ts";

export type CampaignRow = z.infer<typeof mappings.campaignDaily>;
export type DeviceRow = z.infer<typeof mappings.deviceDaily>;
export type LandingPageRow = z.infer<typeof mappings.landingPageDaily>;
export type PageRow = z.infer<typeof mappings.pageDaily>;
export type EventRow = z.infer<typeof mappings.eventsDaily>;

/** One base row's measures as whole numbers, amounts in cents. */
export interface Ga4Day {
  sessions: number;
  engagedSessions: number;
  screenPageViews: number;
  keyEvents: number;
  totalRevenueCents: number;
  userEngagementSeconds: number;
  newUsers: number;
  eventCount: number;
  addToCarts: number;
  checkouts: number;
  purchases: number;
  purchaseRevenueCents: number;
  /** The events behind eventCount and keyEvents, by name. */
  events: Record<string, number>;
}

const MEASURES = [
  "sessions",
  "engagedSessions",
  "screenPageViews",
  "keyEvents",
  "totalRevenueCents",
  "userEngagementSeconds",
  "newUsers",
  "eventCount",
  "addToCarts",
  "checkouts",
  "purchases",
  "purchaseRevenueCents",
] as const;
export type Measures = Pick<Ga4Day, (typeof MEASURES)[number]>;

/** Splits a whole number by weights, the largest remainders rounded up, so the parts add up. */
export function splitBy(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((n, w) => n + w, 0);
  const exact = weights.map((w) => (sum === 0 ? 0 : (total * w) / sum));
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((n, p) => n + p, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left-- <= 0) break;
    parts[i] = (parts[i] ?? 0) + 1;
  }
  return parts;
}

/**
 * Every measure split on one set of weights, so each part adds up to the whole and each part makes
 * sense on its own: engaged sessions within its sessions, a funnel that narrows (add-to-carts at
 * least checkouts, checkouts at least purchases), and revenue only where there are purchases.
 */
export function splitConsistently(m: Measures, weights: readonly number[]): Measures[] {
  const by = (total: number) => splitBy(total, weights);
  const sessions = by(m.sessions);
  const bounced = splitBy(m.sessions - m.engagedSessions, sessions);
  const purchases = by(m.purchases);
  const extraCheckouts = by(m.checkouts - m.purchases);
  const extraCarts = by(m.addToCarts - m.checkouts);
  // Revenue follows purchases; with none at all, it follows sessions (refunds, subscriptions).
  const revenueWeights = m.purchases > 0 ? purchases : sessions;
  const purchaseCents = splitBy(m.purchaseRevenueCents, revenueWeights);
  const totalCents = splitBy(m.totalRevenueCents, revenueWeights);
  const rest = (
    ["screenPageViews", "keyEvents", "userEngagementSeconds", "newUsers", "eventCount"] as const
  ).map((k) => [k, by(m[k])] as const);
  return weights.map((_, i) => {
    const s = sessions[i] ?? 0;
    const p = purchases[i] ?? 0;
    const checkouts = p + (extraCheckouts[i] ?? 0);
    const part: Measures = {
      sessions: s,
      engagedSessions: s - (bounced[i] ?? 0),
      purchases: p,
      checkouts,
      addToCarts: checkouts + (extraCarts[i] ?? 0),
      purchaseRevenueCents: purchaseCents[i] ?? 0,
      totalRevenueCents: totalCents[i] ?? 0,
      screenPageViews: 0,
      keyEvents: 0,
      userEngagementSeconds: 0,
      newUsers: 0,
      eventCount: 0,
    };
    for (const [k, parts] of rest) part[k] = parts[i] ?? 0;
    return part;
  });
}

function splitMeasures(m: Measures, weights: readonly number[], r: Rng): Measures[] {
  return splitConsistently(
    m,
    weights.map((w) => r.jitter(w, 0.25)),
  );
}

function measureFields(m: Measures, currency: string) {
  return {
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
    currency,
  };
}

const empty = (m: Measures) => MEASURES.every((k) => m[k] === 0);

/** The campaigns a source and medium's sessions came from, with their weights. */
function campaignsOf(source: string, medium: string): [name: string, id: string, w: number][] {
  if (medium === "cpc") {
    // Auto-tagged Google Ads: the campaign's own name and id.
    return [
      ["Search | Brand", "g-101", 0.35],
      ["Search | Coffee beans", "g-102", 0.4],
      ["Performance Max | All products", "g-103", 0.25],
    ];
  }
  if (medium === "paid") {
    return [
      ["Prospecting | Subscriptions", "(not set)", 0.65],
      ["Retargeting | Cart viewers", "(not set)", 0.35],
    ];
  }
  if (medium === "email") {
    return [
      ["weekly_roast_newsletter", "(not set)", 0.55],
      ["welcome_series", "(not set)", 0.3],
      ["winback", "(not set)", 0.15],
    ];
  }
  if (medium === "organic") return [["(organic)", "(not set)", 1]];
  if (medium === "referral") return [["(referral)", "(not set)", 1]];
  return [[source === "(direct)" ? "(direct)" : "(not set)", "(not set)", 1]];
}

const DEVICES: [device: string, newVsReturning: string, weight: number][] = [
  ["mobile", "new", 0.3],
  ["mobile", "returning", 0.32],
  ["desktop", "new", 0.12],
  ["desktop", "returning", 0.22],
  ["tablet", "new", 0.015],
  ["tablet", "returning", 0.015],
];

const LANDING_PAGES: [path: string, weight: number][] = [
  ["/", 0.3],
  ["/collections/single-origin", 0.16],
  ["/products/house-blend", 0.12],
  ["/products/ethiopia-guji", 0.08],
  ["/subscriptions", 0.1],
  ["/blog/how-to-brew-pour-over", 0.12],
  ["/blog/storing-coffee-beans", 0.06],
  ["/products/cold-brew-kit", 0.06],
];

const PAGES: [path: string, weight: number][] = [
  ...LANDING_PAGES,
  ["/cart", 0.09],
  ["/checkouts/thank-you", 0.02],
  ["/pages/about", 0.03],
  ["/account/login", 0.02],
];

/** The day's rows of every re-cut, for one channel group's base rows. */
export function ga4Recuts(
  date: string,
  base: readonly { channelGroup: string; source: string; medium: string; day: Ga4Day }[],
  currency: string,
): {
  campaign: CampaignRow[];
  device: DeviceRow[];
  landing: LandingPageRow[];
  page: PageRow[];
  events: EventRow[];
} {
  const out = {
    campaign: [] as CampaignRow[],
    device: [] as DeviceRow[],
    landing: [] as LandingPageRow[],
    page: [] as PageRow[],
    events: [] as EventRow[],
  };
  const byGroup = new Map<string, Ga4Day>();
  for (const { channelGroup, source, medium, day } of base) {
    const campaigns = campaignsOf(source, medium);
    const parts = splitMeasures(
      day,
      campaigns.map((c) => c[2]),
      rng("ga4-campaign", date, source, medium),
    );
    campaigns.forEach(([campaignName, campaignId], i) => {
      const m = parts[i];
      if (!m || empty(m)) return;
      out.campaign.push({
        date,
        campaignName,
        campaignId,
        source,
        medium,
        channelGroup,
        ...measureFields(m, currency),
      });
    });
    const into = byGroup.get(channelGroup);
    if (!into) {
      byGroup.set(channelGroup, { ...day, events: { ...day.events } });
      continue;
    }
    for (const k of MEASURES) into[k] += day[k];
    for (const [name, n] of Object.entries(day.events)) {
      into.events[name] = (into.events[name] ?? 0) + n;
    }
  }

  for (const [channelGroup, day] of byGroup) {
    const devices = splitMeasures(
      day,
      DEVICES.map((d) => d[2]),
      rng("ga4-device", date, channelGroup),
    );
    DEVICES.forEach(([deviceCategory, newVsReturning], i) => {
      const m = devices[i];
      if (!m || empty(m)) return;
      out.device.push({
        date,
        deviceCategory,
        newVsReturning,
        channelGroup,
        ...measureFields(m, currency),
      });
    });

    const landing = splitMeasures(
      day,
      LANDING_PAGES.map((p) => p[1]),
      rng("ga4-landing", date, channelGroup),
    );
    LANDING_PAGES.forEach(([landingPage], i) => {
      const m = landing[i];
      if (!m || empty(m)) return;
      out.landing.push({
        date,
        landingPage,
        folded: false,
        channelGroup,
        ...measureFields(m, currency),
      });
    });

    // Pages carry only what happens on a page: views, events, key events and engaged time.
    const pages = splitMeasures(
      day,
      PAGES.map((p) => p[1]),
      rng("ga4-page", date, channelGroup),
    );
    PAGES.forEach(([pagePath], i) => {
      const m = pages[i];
      if (!m || m.screenPageViews + m.eventCount === 0) return;
      out.page.push({
        date,
        pagePath,
        folded: false,
        channelGroup,
        screenPageViews: m.screenPageViews,
        eventCount: m.eventCount,
        keyEvents: String(m.keyEvents),
        userEngagementSeconds: m.userEngagementSeconds,
      });
    });

    for (const [eventName, n] of Object.entries(day.events)) {
      if (n === 0) continue;
      const key = eventName === "purchase" || eventName === "sign_up";
      out.events.push({
        date,
        eventName,
        channelGroup,
        eventCount: n,
        keyEvents: key ? String(n) : "0",
        // The value a purchase event carries is its revenue; no other event sends one.
        eventValue: eventName === "purchase" ? money(day.purchaseRevenueCents) : "0",
        currency,
      });
    }
  }
  return out;
}
