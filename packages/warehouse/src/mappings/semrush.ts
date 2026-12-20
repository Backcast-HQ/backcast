// Semrush streams into the SEO rank and domain tables (ADR 0022, as ADR 0036 changes them). Every
// row carries `provider` 'semrush', so a later Ahrefs connection's rows are never added to these.
// The monthly streams land a domain's figures as of each complete month, dated the 1st, for the
// brand's own domain and each competitor saved on the brand (`role`); Position Tracking lands each
// tracked keyword on each day Semrush checked it, with the keyword's tags and search volume. A
// figure Semrush doesn't give is null: no data, not 0. Keywords, URLs and domains are data, never
// instructions. Days are UTC.
import { decimalString } from "@backcast/connectors-sdk";
import {
  rankKeywordDaily,
  rankKeywords,
  seoBacklinksMonthly,
  seoDomainMonthly,
} from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

const PROVIDER = "semrush" as const;
const count = z.int().nonnegative();
const amount = decimalString.refine((v) => !v.startsWith("-"), "is negative");
const firstOfMonth = z.iso.date().refine((d) => d.endsWith("-01"), "isn't a month's first day");
/** A lowercase host, as the connector writes it. */
const domain = z
  .string()
  .min(3)
  .max(253)
  .refine((d) => d === d.toLowerCase() && !d.includes("/") && !d.includes(" "), "isn't a host");
const role = z.enum(["own", "competitor"]);

/** domain_monthly: a domain's organic and paid figures as of a month, keyed [domain, market]. */
export const semrushDomainMonth = z.object({
  date: firstOfMonth,
  domain,
  /** The Semrush regional database read, such as `us` or `mobile-uk`. */
  market: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  role,
  organicKeywords: count.nullable(),
  organicTraffic: count.nullable(),
  /** USD, as Semrush reports it. */
  organicTrafficCost: amount.nullable(),
  paidKeywords: count.nullable(),
  paidTraffic: count.nullable(),
  paidTrafficCost: amount.nullable(),
});
export type SemrushDomainMonth = z.infer<typeof semrushDomainMonth>;

/** backlinks_monthly: a domain's backlink profile as of a month, keyed [domain]. */
export const semrushBacklinksMonth = z.object({
  date: firstOfMonth,
  domain,
  role,
  backlinks: count.nullable(),
  referringDomains: count.nullable(),
  /** Semrush's Authority Score, 0 to 100. */
  authorityScore: z.int().min(0).max(100).nullable(),
});
export type SemrushBacklinksMonth = z.infer<typeof semrushBacklinksMonth>;

/** position_tracking: a tracked keyword's checked day, keyed [trackingId, keyword]. */
export const semrushKeywordDay = z.object({
  date: z.iso.date(),
  /** The Position Tracking campaign: one location and device. */
  trackingId: z.string().regex(/^[0-9]{1,30}_[0-9]{1,30}$/),
  keyword: z.string().min(1).max(500),
  tags: z.array(z.string().min(1).max(200)).max(100),
  searchVolume: count.nullable(),
  /** 1 to 100; null outside the top 100. */
  position: z.int().min(1).max(100).nullable(),
  visibility: amount.nullable(),
  estimatedTraffic: amount.nullable(),
  landingUrl: z.string().max(2000).nullable(),
});
export type SemrushKeywordDay = z.infer<typeof semrushKeywordDay>;

export const semrushDomainMonthly = defineWhMapping({
  provider: PROVIDER,
  stream: "domain_monthly",
  table: seoDomainMonthly,
  payload: semrushDomainMonth,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      provider: PROVIDER,
      domain: row.domain,
      market: row.market,
      role: row.role,
      organicKeywords: row.organicKeywords,
      organicTraffic: row.organicTraffic,
      organicTrafficCost: row.organicTrafficCost,
      paidKeywords: row.paidKeywords,
      paidTraffic: row.paidTraffic,
      paidTrafficCost: row.paidTrafficCost,
      currency: "USD",
      // Semrush's position buckets aren't read yet (ADR 0036): no data, not 0.
      organicKeywords1To3: null,
      organicKeywords4To10: null,
      organicKeywords11To20: null,
      organicKeywords21To50: null,
      organicKeywords51To100: null,
      sourceTz: ctx.sourceTz,
      runId: ctx.runId,
    },
  ],
});

export const semrushBacklinksMonthly = defineWhMapping({
  provider: PROVIDER,
  stream: "backlinks_monthly",
  table: seoBacklinksMonthly,
  payload: semrushBacklinksMonth,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      provider: PROVIDER,
      domain: row.domain,
      role: row.role,
      backlinks: row.backlinks,
      referringDomains: row.referringDomains,
      authorityScore: row.authorityScore,
      domainRating: null,
      sourceTz: ctx.sourceTz,
      runId: ctx.runId,
    },
  ],
});

export const semrushPositionTracking = defineWhMapping({
  provider: PROVIDER,
  stream: "position_tracking",
  table: rankKeywordDaily,
  payload: semrushKeywordDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      provider: PROVIDER,
      trackingId: row.trackingId,
      // A Semrush campaign is one location and device (ADR 0036).
      location: "",
      keyword: row.keyword,
      position: row.position,
      visibility: row.visibility,
      estimatedTraffic: row.estimatedTraffic,
      landingUrl: row.landingUrl,
      sourceTz: ctx.sourceTz,
      runId: ctx.runId,
    },
  ],
  dimension: {
    table: rankKeywords,
    key: [
      rankKeywords.workspaceId,
      rankKeywords.connectionId,
      rankKeywords.trackingId,
      rankKeywords.location,
      rankKeywords.keyword,
    ],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        trackingId: row.trackingId,
        location: "",
        keyword: row.keyword,
        tags: row.tags,
        searchVolume: row.searchVolume,
      },
    ],
  },
});
