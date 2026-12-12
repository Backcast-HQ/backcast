// Creatives (ADR 0035): LinkedIn's ads, a level below the campaign with no ad group between. The
// statistics finder pivots by campaign and creative together, so each element names both; names,
// formats and landing pages come from the creatives finder.

import { decimalString, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";
import { urnId } from "./client.ts";
import { ACTION_FIELDS, amount, analyticsElement, pad, REPORT_FIELDS, wholeCount } from "./rows.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const count = z.int().nonnegative();
const id = z.string().regex(/^\d+$/);

/** The delivery measures the creative re-cut carries: a subset of the campaign report's. */
export const CREATIVE_MEASURES = [
  "impressions",
  "clicks",
  "spend",
  "videoViews",
  "videoP25",
  "videoP50",
  "videoP75",
  "videoP100",
] as const;

/** The adAnalytics fields the creative report asks for. */
export const CREATIVE_FIELDS = CREATIVE_MEASURES.map((m) => REPORT_FIELDS[m]);

export const AD_TYPES = [
  "SINGLE_IMAGE",
  "VIDEO",
  "CAROUSEL",
  "TEXT_AD",
  "SPOTLIGHT",
  "OTHER",
] as const;

export const creativeRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  creativeId: id,
  creativeName: z.string().min(1),
  /** The creative's intendedStatus (ACTIVE, PAUSED, ARCHIVED, REMOVED and so on). */
  adStatus: z.string().optional(),
  adType: z.enum(AD_TYPES).optional(),
  /** The landing page without its query string or fragment, with a lowercase host. */
  finalUrl: z
    .string()
    .max(2000)
    .regex(/^[^?#]*$/)
    .optional(),
  impressions: count,
  clicks: count,
  spend: decimalString,
  videoViews: count,
  videoP25: count,
  videoP50: count,
  videoP75: count,
  videoP100: count,
  currency,
});
export type CreativeRow = z.infer<typeof creativeRow>;

export const creativeActionsRow = z.object({
  date: z.iso.date(),
  campaignId: id,
  creativeId: id,
  actionType: z.string().min(1),
  conversions: decimalString,
  conversionsValue: decimalString,
  currency,
});
export type CreativeActionsRow = z.infer<typeof creativeActionsRow>;

/** What the creatives finder says about a creative. */
export interface CreativeInfo {
  name?: string;
  status?: string;
  adType?: (typeof AD_TYPES)[number];
  finalUrl?: string;
}

/**
 * The day, campaign and creative of a statistics element pivoted by CAMPAIGN and CREATIVE. Each
 * pivot value is read by its URN type, not its place in the list.
 */
function keyOf(raw: unknown): { date: string; campaignId: string; creativeId: string } {
  const element = analyticsElement.parse(raw);
  const { year, month, day } = element.dateRange.start;
  const of = (kind: string) => {
    const urn = element.pivotValues.find((v) => v.startsWith(`urn:li:${kind}:`));
    return urnId(urn);
  };
  const campaignId = of("sponsoredCampaign");
  const creativeId = of("sponsoredCreative");
  if (!campaignId || !creativeId)
    // A shape that will never parse fails the run without retries, rather than drop spend.
    throw new PermanentError("LinkedIn pivots are not a campaign and creative");
  return { date: `${year}-${pad(month)}-${pad(day)}`, campaignId, creativeId };
}

const WORDS: Record<(typeof AD_TYPES)[number], string> = {
  SINGLE_IMAGE: "Single image ad",
  VIDEO: "Video ad",
  CAROUSEL: "Carousel ad",
  TEXT_AD: "Text ad",
  SPOTLIGHT: "Spotlight ad",
  OTHER: "Ad",
};

export function toCreativeRow(
  raw: unknown,
  creatives: ReadonlyMap<string, CreativeInfo>,
  rowCurrency: string,
): CreativeRow {
  const element = analyticsElement.parse(raw);
  const key = keyOf(raw);
  const info = creatives.get(key.creativeId);
  const counts: Record<string, number> = {};
  for (const m of CREATIVE_MEASURES) {
    if (m !== "spend") counts[m] = wholeCount(element[REPORT_FIELDS[m]], REPORT_FIELDS[m]);
  }
  return creativeRow.parse({
    ...key,
    // A creative with no name of its own is named by its format and id, so it never shows blank.
    creativeName: info?.name?.trim() || `${WORDS[info?.adType ?? "OTHER"]} ${key.creativeId}`,
    ...(info?.status ? { adStatus: info.status } : {}),
    ...(info?.adType ? { adType: info.adType } : {}),
    ...(info?.finalUrl ? { finalUrl: info.finalUrl } : {}),
    ...counts,
    spend: amount(element[REPORT_FIELDS.spend], REPORT_FIELDS.spend),
    currency: rowCurrency,
  });
}

/** One row per conversion type a creative's day has, as the campaign actions are read. */
export function toCreativeActionsRows(raw: unknown, rowCurrency: string): CreativeActionsRow[] {
  const element = analyticsElement.parse(raw);
  const key = keyOf(raw);
  const rows: CreativeActionsRow[] = [];
  for (const [actionType, fields] of Object.entries(ACTION_FIELDS)) {
    const conversions = String(wholeCount(element[fields.count], fields.count));
    const value = fields.value ? amount(element[fields.value], fields.value) : "0";
    if (Number(conversions) === 0 && Number(value) === 0) continue;
    rows.push(
      creativeActionsRow.parse({
        ...key,
        actionType,
        conversions,
        conversionsValue: value,
        currency: rowCurrency,
      }),
    );
  }
  return rows;
}

/**
 * A landing page as the warehouse keeps it: scheme, lowercase host and path, without the query
 * string or fragment, which carry tracking parameters and can carry personal data.
 */
export function landingPage(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
  const page = `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname}`;
  return page.length <= 2000 ? page : undefined;
}

/** A campaign's format in this connector's ad types: the fallback for a creative's own. */
export function typeOfFormat(format: string | undefined): CreativeInfo["adType"] {
  switch (format) {
    case "STANDARD_UPDATE":
      return "SINGLE_IMAGE";
    case "SINGLE_VIDEO":
      return "VIDEO";
    case "CAROUSEL":
      return "CAROUSEL";
    case "TEXT_AD":
      return "TEXT_AD";
    case "SPOTLIGHT":
      return "SPOTLIGHT";
    case undefined:
      return undefined;
    default:
      return "OTHER";
  }
}

const creativeRecord = z
  .object({
    id: z.string(),
    campaign: z.string().optional(),
    name: z.string().nullish(),
    intendedStatus: z.string().optional(),
    content: z.record(z.string(), z.unknown()).optional(),
  })
  .loose();

/**
 * A creative's name, status, format and landing page. The format is read off its content where
 * the content says it (a text ad, a spotlight, a video ad), else off its campaign's format, as
 * Campaign Manager shows it. The landing page is the content's own, where it has one (text and
 * spotlight ads); a sponsored post's link lives on the post, which isn't read.
 */
export function toCreativeInfo(
  raw: unknown,
  formatOfCampaign: (campaignId: string) => string | undefined,
): [string, CreativeInfo] | null {
  const parsed = creativeRecord.safeParse(raw);
  if (!parsed.success) return null;
  const c = parsed.data;
  const creativeId = urnId(c.id) ?? (/^\d+$/.test(c.id) ? c.id : null);
  if (!creativeId) return null;
  const content = c.content ?? {};
  const has = (k: string) => content[k] !== undefined && content[k] !== null;
  const campaignId = urnId(c.campaign);
  const adType: CreativeInfo["adType"] = has("textAd")
    ? "TEXT_AD"
    : has("spotlight")
      ? "SPOTLIGHT"
      : has("videoAd")
        ? "VIDEO"
        : typeOfFormat(campaignId ? formatOfCampaign(campaignId) : undefined);
  let page: string | undefined;
  for (const part of Object.values(content)) {
    if (part && typeof part === "object" && "landingPage" in part) {
      page = landingPage((part as { landingPage: unknown }).landingPage);
      if (page) break;
    }
  }
  return [
    creativeId,
    {
      ...(c.name?.trim() ? { name: c.name.trim() } : {}),
      ...(c.intendedStatus ? { status: c.intendedStatus } : {}),
      ...(adType ? { adType } : {}),
      ...(page ? { finalUrl: page } : {}),
    },
  ];
}

/**
 * A metadata ad format (TEXT_AD, SPOTLIGHT_V2, SPONSORED_VIDEO and so on) in this connector's ad
 * types. LinkedIn publishes no list of them, so each is read by the word it carries.
 */
export function typeOfAdFormat(format: string): (typeof AD_TYPES)[number] {
  const f = format.toUpperCase();
  if (f.includes("TEXT_AD")) return "TEXT_AD";
  if (f.includes("SPOTLIGHT")) return "SPOTLIGHT";
  if (f.includes("CAROUSEL")) return "CAROUSEL";
  if (f.includes("VIDEO")) return "VIDEO";
  if (f.includes("IMAGE")) return "SINGLE_IMAGE";
  return "OTHER";
}

const creativeMetadata = z
  .object({
    metadata: z
      .object({ adFormat: z.string().optional(), landingPage: z.string().optional() })
      .loose()
      .optional(),
  })
  .loose();

/**
 * What a creative's metadata (a single-creative read, API 202610 on) adds: the landing page and
 * format of the post it sponsors, which the creatives finder doesn't carry. Each is taken over the
 * finder's, being the post's own.
 */
export function withMetadata(info: CreativeInfo | undefined, raw: unknown): CreativeInfo {
  const base = info ?? {};
  const parsed = creativeMetadata.safeParse(raw);
  const meta = parsed.success ? parsed.data.metadata : undefined;
  const page = landingPage(meta?.landingPage);
  return {
    ...base,
    ...(meta?.adFormat ? { adType: typeOfAdFormat(meta.adFormat) } : {}),
    ...(page ? { finalUrl: page } : {}),
  };
}
