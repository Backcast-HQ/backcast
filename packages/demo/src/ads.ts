// The demo's ad platform detail below the campaign (ADR 0035): Google's ad groups, ads, devices,
// keywords, search terms, ad group actions and search impression share, Meta's ad sets, ads and
// devices with their actions, and both platforms' reach per week and month. Every re-cut is split
// from its campaign's day, so its parts add up exactly to the campaign row. Every name is invented.
import type { mappings } from "@backcast/warehouse";
import type { z } from "zod";
import { splitBy } from "./ga4.ts";
import { money, rng, type Rng } from "./random.ts";

export type GoogleAdGroupRow = z.infer<typeof mappings.adGroupDailyRow>;
export type GoogleAdRow = z.infer<typeof mappings.adDailyRow>;
export type GoogleDeviceRow = z.infer<typeof mappings.deviceDailyRow>;
export type GoogleKeywordRow = z.infer<typeof mappings.keywordDailyRow>;
export type GoogleSearchTermRow = z.infer<typeof mappings.searchTermDailyRow>;
export type GoogleAdGroupActionRow = z.infer<typeof mappings.adGroupActionDailyRow>;
export type GoogleSearchShareRow = z.infer<typeof mappings.searchShareDailyRow>;
export type MetaAdSetRow = z.infer<typeof mappings.adSetInsightsDaily>;
export type MetaAdRow = z.infer<typeof mappings.adInsightsDaily>;
export type MetaDeviceRow = z.infer<typeof mappings.deviceInsightsDaily>;
export type MetaAdActionRow = z.infer<typeof mappings.adActionsDaily>;
export type MetaDeviceActionRow = z.infer<typeof mappings.deviceActionsDaily>;
export type ReachRow = z.infer<typeof mappings.reachPeriodRow>;

export interface AdDetailStreams {
  "google-ads/ad_group_daily": GoogleAdGroupRow[];
  "google-ads/ad_daily": GoogleAdRow[];
  "google-ads/device_daily": GoogleDeviceRow[];
  "google-ads/keyword_daily": GoogleKeywordRow[];
  "google-ads/search_term_daily": GoogleSearchTermRow[];
  "google-ads/ad_group_action_daily": GoogleAdGroupActionRow[];
  "google-ads/search_share_daily": GoogleSearchShareRow[];
  "google-ads/reach_weekly": ReachRow[];
  "google-ads/reach_monthly": ReachRow[];
  "meta-ads/ad_set_insights_daily": MetaAdSetRow[];
  "meta-ads/ad_insights_daily": MetaAdRow[];
  "meta-ads/device_insights_daily": MetaDeviceRow[];
  "meta-ads/ad_actions_daily": MetaAdActionRow[];
  "meta-ads/device_actions_daily": MetaDeviceActionRow[];
  "meta-ads/reach_weekly": ReachRow[];
  "meta-ads/reach_monthly": ReachRow[];
}

export function emptyAdDetail(): AdDetailStreams {
  return {
    "google-ads/ad_group_daily": [],
    "google-ads/ad_daily": [],
    "google-ads/device_daily": [],
    "google-ads/keyword_daily": [],
    "google-ads/search_term_daily": [],
    "google-ads/ad_group_action_daily": [],
    "google-ads/search_share_daily": [],
    "google-ads/reach_weekly": [],
    "google-ads/reach_monthly": [],
    "meta-ads/ad_set_insights_daily": [],
    "meta-ads/ad_insights_daily": [],
    "meta-ads/device_insights_daily": [],
    "meta-ads/ad_actions_daily": [],
    "meta-ads/device_actions_daily": [],
    "meta-ads/reach_weekly": [],
    "meta-ads/reach_monthly": [],
  };
}

/** A campaign's day, as the campaign rows report it. */
export interface CampaignDay {
  impressions: number;
  clicks: number;
  spendCents: number;
  purchases: number;
  purchaseValueCents: number;
}

/** One conversion action's count and value on a campaign's day. */
export interface ActionDay {
  id: string;
  name: string;
  category: string;
  conversions: number;
  valueCents: number;
}

const SITE = "https://fernhill.example";

interface GoogleAd {
  id: string;
  name: string;
  path: string;
  share: number;
}
interface GoogleKeyword {
  id: string;
  text: string;
  matchType: "EXACT" | "PHRASE" | "BROAD";
  share: number;
}
interface GoogleAdGroup {
  id: string;
  name: string;
  type: "SEARCH_STANDARD" | "ASSET_GROUP";
  share: number;
  ads: GoogleAd[];
  keywords: GoogleKeyword[];
  /** Search terms and their shares; what's left folds into "(other)". */
  terms: [term: string, matchType: string, share: number][];
  /** Google's search impression share, and the share lost to budget, on an ordinary day. */
  searchShare?: [share: number, budgetLost: number];
}

const GOOGLE_GROUPS: Record<string, GoogleAdGroup[]> = {
  "g-101": [
    {
      id: "ag-1011",
      name: "Brand terms",
      type: "SEARCH_STANDARD",
      share: 1,
      ads: [
        { id: "ad-10111", name: "Brand | Fernhill", path: "/", share: 0.7 },
        { id: "ad-10112", name: "Brand | Subscriptions", path: "/pages/subscribe", share: 0.3 },
      ],
      keywords: [
        { id: "kw-10111", text: "fernhill coffee", matchType: "EXACT", share: 0.65 },
        { id: "kw-10112", text: "fernhill coffee roasters", matchType: "PHRASE", share: 0.35 },
      ],
      terms: [
        ["fernhill coffee", "EXACT", 0.55],
        ["fernhill coffee roasters", "PHRASE", 0.3],
        ["fernhill coffee subscription", "PHRASE", 0.1],
      ],
      searchShare: [0.88, 0.01],
    },
  ],
  "g-102": [
    {
      id: "ag-1021",
      name: "Whole bean coffee",
      type: "SEARCH_STANDARD",
      share: 0.6,
      ads: [
        { id: "ad-10211", name: "Beans | Fresh roasted", path: "/collections/coffee", share: 0.6 },
        { id: "ad-10212", name: "Beans | House Blend", path: "/products/house-blend", share: 0.4 },
      ],
      keywords: [
        { id: "kw-10211", text: "coffee beans", matchType: "PHRASE", share: 0.45 },
        { id: "kw-10212", text: "fresh roasted coffee", matchType: "EXACT", share: 0.3 },
        { id: "kw-10213", text: "light roast coffee beans", matchType: "BROAD", share: 0.25 },
      ],
      terms: [
        ["best coffee beans", "PHRASE", 0.22],
        ["fresh roasted coffee", "EXACT", 0.18],
        ["light roast coffee beans", "BROAD", 0.14],
        ["ethiopian coffee beans", "BROAD", 0.1],
      ],
      searchShare: [0.34, 0.22],
    },
    {
      id: "ag-1022",
      name: "Coffee subscriptions",
      type: "SEARCH_STANDARD",
      share: 0.4,
      ads: [
        { id: "ad-10221", name: "Subscriptions | Save 15%", path: "/pages/subscribe", share: 1 },
      ],
      keywords: [
        { id: "kw-10221", text: "coffee subscription", matchType: "PHRASE", share: 0.7 },
        { id: "kw-10222", text: "monthly coffee delivery", matchType: "BROAD", share: 0.3 },
      ],
      terms: [
        ["coffee subscription", "PHRASE", 0.35],
        ["coffee of the month club", "BROAD", 0.15],
        ["monthly coffee delivery", "BROAD", 0.12],
      ],
      // Thin enough that some days fall under 10%, which Google sends as a bound.
      searchShare: [0.14, 0.3],
    },
  ],
  "g-103": [
    {
      id: "ag-1031",
      name: "All products",
      type: "ASSET_GROUP",
      share: 1,
      ads: [],
      keywords: [],
      terms: [],
    },
  ],
};

/** Performance Max's search terms, per campaign: it has no ad groups to report them by. */
const PMAX_TERMS: Record<string, [term: string, share: number][]> = {
  "g-103": [
    ["coffee beans online", 0.2],
    ["pour over kettle", 0.08],
    ["ceramic coffee mug", 0.05],
  ],
};

const GOOGLE_DEVICES: [device: "MOBILE" | "DESKTOP" | "TABLET", share: number][] = [
  ["MOBILE", 0.58],
  ["DESKTOP", 0.37],
  ["TABLET", 0.05],
];

/** Daily weights near each share, so the parts move a little from day to day. */
const weigh = (r: Rng, shares: readonly number[]) => shares.map((s) => s * r.jitter(1, 0.15));

/** A campaign's day and its actions, split on one set of weights: each part adds up exactly. */
function splitDay(
  d: CampaignDay,
  all: { conversions: number; valueCents: number },
  weights: readonly number[],
) {
  const impressions = splitBy(d.impressions, weights);
  const clicks = splitBy(d.clicks, impressions);
  const spend = splitBy(d.spendCents, clicks);
  const purchases = splitBy(d.purchases, clicks);
  const value = splitBy(d.purchaseValueCents, d.purchases > 0 ? purchases : clicks);
  const allConversions = splitBy(all.conversions, clicks);
  const allValue = splitBy(all.valueCents, d.purchases > 0 ? purchases : clicks);
  return weights.map((_, i) => ({
    impressions: impressions[i] ?? 0,
    clicks: clicks[i] ?? 0,
    spendCents: spend[i] ?? 0,
    purchases: purchases[i] ?? 0,
    purchaseValueCents: value[i] ?? 0,
    allConversions: allConversions[i] ?? 0,
    allValueCents: allValue[i] ?? 0,
  }));
}

type Part = ReturnType<typeof splitDay>[number];

const googleCore = (p: Part) => ({
  impressions: p.impressions,
  clicks: p.clicks,
  costMicros: String(p.spendCents * 10_000),
  conversions: String(p.purchases),
  conversionsValue: money(p.purchaseValueCents),
  allConversions: String(p.allConversions),
  allConversionsValue: money(p.allValueCents),
});

/** Google's all-conversions columns for a campaign's day: every action, primary or secondary. */
export function googleAllConversions(actions: readonly ActionDay[]) {
  return {
    conversions: actions.reduce((n, a) => n + a.conversions, 0),
    valueCents: actions.reduce((n, a) => n + a.valueCents, 0),
  };
}

/** A share as Google sends it: four decimals, and a bound under 10% (or over 90% lost). */
function googleRate(share: number, bound: "under" | "over"): string {
  if (bound === "under" && share < 0.1) return "0.0999";
  if (bound === "over" && share > 0.9) return "0.9001";
  return Math.min(1, Math.max(0, share)).toFixed(4);
}

function searchShareRow(
  r: Rng,
  date: string,
  campaignId: string,
  adGroupId: string,
  impressions: number,
  [share, budgetLost]: [number, number],
): GoogleSearchShareRow {
  const s = Math.min(0.97, r.jitter(share, 0.35));
  const budget = Math.min(1 - s, r.jitter(budgetLost, 0.3));
  return {
    date,
    campaignId,
    adGroupId,
    impressions,
    searchImpressionShare: googleRate(s, "under"),
    budgetLostShare: googleRate(budget, "over"),
    rankLostShare: googleRate(Math.max(0, 1 - s - budget), "over"),
  };
}

/** Google's detail for one campaign's day. */
export function googleDetail(
  out: AdDetailStreams,
  date: string,
  campaign: { id: string; type: string },
  d: CampaignDay,
  actions: readonly ActionDay[],
  currency: string,
): void {
  const r = rng("google-detail", campaign.id, date);
  const all = googleAllConversions(actions);
  const base = { date, campaignId: campaign.id, channelType: campaign.type, currency };
  const groups = GOOGLE_GROUPS[campaign.id] ?? [];
  const groupWeights = weigh(
    r,
    groups.map((g) => g.share),
  );
  const groupParts = splitDay(d, all, groupWeights);
  // Each action split as the purchases are (on the parts' clicks), so a group's purchase action
  // matches its own conversions exactly.
  const clicks = groupParts.map((p) => p.clicks);
  const actionParts = actions.map((a) => {
    const conversions = splitBy(a.conversions, clicks);
    return {
      action: a,
      conversions,
      value: splitBy(a.valueCents, a.conversions > 0 ? conversions : clicks),
    };
  });
  let searchImpressions = 0;
  for (const [gi, g] of groups.entries()) {
    const part = groupParts[gi];
    if (!part) continue;
    out["google-ads/ad_group_daily"].push({
      ...base,
      adGroupId: g.id,
      adGroupName: g.name,
      adGroupStatus: "ENABLED",
      adGroupType: g.type,
      ...googleCore(part),
    });
    for (const { action, conversions, value } of actionParts) {
      out["google-ads/ad_group_action_daily"].push({
        date,
        campaignId: campaign.id,
        adGroupId: g.id,
        conversionActionId: action.id,
        conversionActionName: action.name,
        conversionActionCategory: action.category,
        conversions: String(conversions[gi] ?? 0),
        conversionsValue: money(value[gi] ?? 0),
        currency,
      });
    }
    const allPart = { conversions: part.allConversions, valueCents: part.allValueCents };
    const adParts = splitDay(
      part,
      allPart,
      weigh(
        r,
        g.ads.map((a) => a.share),
      ),
    );
    for (const [ai, ad] of g.ads.entries()) {
      const p = adParts[ai];
      if (!p) continue;
      out["google-ads/ad_daily"].push({
        ...base,
        adGroupId: g.id,
        adId: ad.id,
        adName: ad.name,
        adStatus: "ENABLED",
        adType: "RESPONSIVE_SEARCH_AD",
        finalUrl: `${SITE}${ad.path}`,
        ...googleCore(p),
      });
    }
    const keywordParts = splitDay(
      part,
      allPart,
      weigh(
        r,
        g.keywords.map((k) => k.share),
      ),
    );
    for (const [ki, k] of g.keywords.entries()) {
      const p = keywordParts[ki];
      if (!p) continue;
      out["google-ads/keyword_daily"].push({
        date,
        campaignId: campaign.id,
        adGroupId: g.id,
        criterionId: k.id,
        keywordText: k.text,
        matchType: k.matchType,
        keywordStatus: "ENABLED",
        ...googleCore(p),
        currency,
      });
    }
    if (g.terms.length > 0) {
      const shares = g.terms.map(([, , s]) => s);
      const termParts = splitDay(
        part,
        allPart,
        weigh(r, [...shares, Math.max(0, 1 - shares.reduce((n, s) => n + s, 0))]),
      );
      for (const [ti, p] of termParts.entries()) {
        const term = g.terms[ti];
        out["google-ads/search_term_daily"].push({
          date,
          campaignId: campaign.id,
          adGroupId: g.id,
          kind: term ? "term" : "other",
          searchTerm: term ? term[0] : "(other)",
          matchType: term ? term[1] : "",
          ...googleCore(p),
          currency,
        });
      }
    }
    if (g.searchShare) {
      searchImpressions += part.impressions;
      out["google-ads/search_share_daily"].push(
        searchShareRow(r, date, campaign.id, g.id, part.impressions, g.searchShare),
      );
    }
  }
  // The campaign's own share, over its Search network impressions: Google weighs its groups'.
  const shared = groups.filter((g) => g.searchShare);
  if (shared.length > 0) {
    const share = shared.reduce((n, g) => n + (g.searchShare?.[0] ?? 0) * g.share, 0);
    const lost = shared.reduce((n, g) => n + (g.searchShare?.[1] ?? 0) * g.share, 0);
    out["google-ads/search_share_daily"].push(
      searchShareRow(r, date, campaign.id, "", searchImpressions, [share, lost]),
    );
  }
  const pmax = PMAX_TERMS[campaign.id];
  if (pmax) {
    const shares = pmax.map(([, s]) => s);
    const termParts = splitDay(
      d,
      all,
      weigh(r, [...shares, Math.max(0, 1 - shares.reduce((n, s) => n + s, 0))]),
    );
    for (const [ti, p] of termParts.entries()) {
      const term = pmax[ti];
      out["google-ads/search_term_daily"].push({
        date,
        campaignId: campaign.id,
        adGroupId: "",
        kind: term ? "term" : "other",
        searchTerm: term ? term[0] : "(other)",
        matchType: "",
        ...googleCore(p),
        currency,
      });
    }
  }
  const deviceParts = splitDay(
    d,
    all,
    weigh(
      r,
      GOOGLE_DEVICES.map(([, s]) => s),
    ),
  );
  for (const [di, [device]] of GOOGLE_DEVICES.entries()) {
    const p = deviceParts[di];
    if (!p) continue;
    out["google-ads/device_daily"].push({ ...base, device, ...googleCore(p) });
  }
}

interface MetaAd {
  id: string;
  name: string;
  type: "VIDEO" | "IMAGE" | "CAROUSEL";
  path: string;
  share: number;
}
interface MetaAdSet {
  id: string;
  name: string;
  share: number;
  ads: MetaAd[];
}

const META_SETS: Record<string, MetaAdSet[]> = {
  "m-201": [
    {
      id: "m-201-s1",
      name: "Lookalike | Subscribers 1%",
      share: 0.55,
      ads: [
        {
          id: "m-201-a1",
          name: "Video | Morning ritual",
          type: "VIDEO",
          path: "/pages/subscribe",
          share: 0.6,
        },
        { id: "m-201-a2", name: "Image | Fresh bag", type: "IMAGE", path: "/", share: 0.4 },
      ],
    },
    {
      id: "m-201-s2",
      name: "Broad | Coffee lovers",
      share: 0.45,
      ads: [
        {
          id: "m-201-a3",
          name: "Carousel | Roasts",
          type: "CAROUSEL",
          path: "/collections/coffee",
          share: 0.5,
        },
        {
          id: "m-201-a4",
          name: "Video | From farm to cup",
          type: "VIDEO",
          path: "/pages/subscribe",
          share: 0.5,
        },
      ],
    },
  ],
  "m-202": [
    {
      id: "m-202-s1",
      name: "Cart viewers | 7 days",
      share: 1,
      ads: [
        {
          id: "m-202-a1",
          name: "Carousel | Your cart",
          type: "CAROUSEL",
          path: "/collections/coffee",
          share: 0.65,
        },
        {
          id: "m-202-a2",
          name: "Image | Free shipping",
          type: "IMAGE",
          path: "/products/house-blend",
          share: 0.35,
        },
      ],
    },
  ],
};

const META_DEVICES: [device: "MOBILE" | "DESKTOP" | "TABLET", share: number][] = [
  ["MOBILE", 0.78],
  ["DESKTOP", 0.18],
  ["TABLET", 0.04],
];

const VIDEO_KEYS = [
  "videoViews",
  "videoViews2s",
  "videoThruplays",
  "videoP25",
  "videoP50",
  "videoP75",
  "videoP100",
] as const;
type Video = Record<(typeof VIDEO_KEYS)[number], number>;

/** A video ad's plays: 2-second plays above 3-second ones, and fewer the further they watch. */
function videoOf(r: Rng, impressions: number): Video {
  const views = Math.round(impressions * r.jitter(0.22, 0.15));
  return {
    videoViews: views,
    videoViews2s: Math.round(views * r.jitter(1.3, 0.05)),
    videoThruplays: Math.round(views * r.jitter(0.35, 0.1)),
    videoP25: Math.round(views * r.jitter(0.7, 0.05)),
    videoP50: Math.round(views * r.jitter(0.45, 0.05)),
    videoP75: Math.round(views * r.jitter(0.3, 0.05)),
    videoP100: Math.round(views * r.jitter(0.2, 0.05)),
  };
}

const metaDelivery = (p: Part) => ({
  impressions: p.impressions,
  clicks: p.clicks,
  spend: money(p.spendCents),
});

/**
 * Meta's detail for one campaign's day. Returns the campaign's video counts, the sum of its video
 * ads', or nothing when it ran none.
 */
export function metaDetail(
  out: AdDetailStreams,
  date: string,
  campaignId: string,
  d: CampaignDay,
  actions: readonly ActionDay[],
  currency: string,
): Partial<Video> {
  const r = rng("meta-detail", campaignId, date);
  const none = { conversions: 0, valueCents: 0 };
  const sets = META_SETS[campaignId] ?? [];
  const setWeights = weigh(
    r,
    sets.map((s) => s.share),
  );
  const setParts = splitDay(d, none, setWeights);
  // Every ad's weight within the campaign, so the actions split across ads in one go.
  const ads: { set: MetaAdSet; ad: MetaAd; part: Part }[] = [];
  let video: Video | null = null;
  for (const [si, set] of sets.entries()) {
    const part = setParts[si];
    if (!part) continue;
    const adParts = splitDay(
      part,
      none,
      weigh(
        r,
        set.ads.map((a) => a.share),
      ),
    );
    let setVideo: Video | null = null;
    for (const [ai, ad] of set.ads.entries()) {
      const p = adParts[ai];
      if (!p) continue;
      const v = ad.type === "VIDEO" ? videoOf(r, p.impressions) : null;
      if (v) {
        setVideo = add(setVideo, v);
        video = add(video, v);
      }
      ads.push({ set, ad, part: p });
      out["meta-ads/ad_insights_daily"].push({
        date,
        campaignId,
        adSetId: set.id,
        adId: ad.id,
        adName: ad.name,
        adStatus: "ACTIVE",
        adType: ad.type,
        finalUrl: `${SITE}${ad.path}`,
        ...metaDelivery(p),
        ...(v ?? {}),
        currency,
      });
    }
    out["meta-ads/ad_set_insights_daily"].push({
      date,
      campaignId,
      adSetId: set.id,
      adSetName: set.name,
      ...metaDelivery(part),
      ...(setVideo ?? {}),
      currency,
    });
  }
  const adWeights = ads.map((a) => a.part.clicks);
  for (const a of actions) {
    const conversions = splitBy(a.conversions, adWeights);
    const value = splitBy(a.valueCents, a.conversions > 0 ? conversions : adWeights);
    for (const [i, { set, ad }] of ads.entries()) {
      out["meta-ads/ad_actions_daily"].push({
        date,
        campaignId,
        adSetId: set.id,
        adId: ad.id,
        actionType: a.id,
        conversions: String(conversions[i] ?? 0),
        conversionsValue: money(value[i] ?? 0),
        currency,
      });
    }
  }
  const deviceWeights = weigh(
    r,
    META_DEVICES.map(([, s]) => s),
  );
  const deviceParts = splitDay(d, none, deviceWeights);
  const deviceViews = video ? splitBy(video.videoViews, deviceWeights) : null;
  for (const [di, [device]] of META_DEVICES.entries()) {
    const p = deviceParts[di];
    if (!p) continue;
    out["meta-ads/device_insights_daily"].push({
      date,
      campaignId,
      device,
      ...metaDelivery(p),
      ...(deviceViews ? { videoViews: deviceViews[di] ?? 0 } : {}),
      currency,
    });
  }
  for (const a of actions) {
    const conversions = splitBy(a.conversions, deviceWeights);
    const value = splitBy(a.valueCents, a.conversions > 0 ? conversions : deviceWeights);
    for (const [di, [device]] of META_DEVICES.entries()) {
      out["meta-ads/device_actions_daily"].push({
        date,
        campaignId,
        device,
        actionType: a.id,
        conversions: String(conversions[di] ?? 0),
        conversionsValue: money(value[di] ?? 0),
        currency,
      });
    }
  }
  return video ?? {};
}

function add(a: Video | null, b: Video): Video {
  if (!a) return { ...b };
  const sum = { ...a };
  for (const k of VIDEO_KEYS) sum[k] += b[k];
  return sum;
}

/** The ISO week's Monday, or the month's first day, a day falls in. */
export function periodStart(date: string, period: "week" | "month"): string {
  if (period === "month") return `${date.slice(0, 7)}-01`;
  const at = Date.parse(`${date}T00:00:00Z`);
  const back = (new Date(at).getUTCDay() + 6) % 7;
  return new Date(at - back * 86_400_000).toISOString().slice(0, 10);
}

/** How often each person saw the ads in a week and a month, on average. */
const FREQUENCY: Record<string, { week: number; month: number }> = {
  google: { week: 1.6, month: 2.6 },
  meta: { week: 1.9, month: 3.4 },
};

/**
 * Reach per week and month, per campaign and for the whole account (an empty campaign id), from
 * the campaigns' daily impressions. A person reached by two campaigns counts once in the account's
 * reach, so it's under the campaigns' sum, and never under the largest campaign's.
 */
export function reachRows(
  platform: "google" | "meta",
  daily: readonly { date: string; campaignId: string; impressions: number }[],
  period: "week" | "month",
): ReachRow[] {
  const frequency = FREQUENCY[platform]?.[period] ?? 2;
  const impressions = new Map<string, Map<string, number>>(); // start -> campaign -> impressions
  for (const row of daily) {
    const start = periodStart(row.date, period);
    const byCampaign = impressions.get(start) ?? new Map<string, number>();
    impressions.set(start, byCampaign);
    byCampaign.set(row.campaignId, (byCampaign.get(row.campaignId) ?? 0) + row.impressions);
  }
  const rows: ReachRow[] = [];
  for (const [date, byCampaign] of impressions) {
    const campaigns = [...byCampaign].map(([campaignId, n]) => {
      const r = rng("reach", platform, period, date, campaignId);
      return { campaignId, impressions: n, reach: Math.round(n / r.jitter(frequency, 0.12)) };
    });
    for (const c of campaigns) rows.push({ date, ...c });
    const total = campaigns.reduce((n, c) => n + c.impressions, 0);
    const sum = campaigns.reduce((n, c) => n + c.reach, 0);
    const largest = Math.max(0, ...campaigns.map((c) => c.reach));
    const overlap = rng("reach", platform, period, date).jitter(0.88, 0.04);
    rows.push({
      date,
      campaignId: "",
      impressions: total,
      reach: Math.max(largest, Math.round(sum * overlap)),
    });
  }
  return rows;
}
