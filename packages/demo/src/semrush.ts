// The demo brand's Semrush data (ADR 0022): its own domain and two competitors saved on the brand,
// by month, and a Position Tracking campaign's daily rankings. Monthly figures climb slowly with
// the season; rankings drift a place or two a day, with some keywords outside the top 100. All
// domains are example ones.
import type { mappings } from "@backcast/warehouse";
import type { z } from "zod";
import { demand } from "./calendar.ts";
import { rng } from "./random.ts";

export type SemrushDomainRow = z.infer<typeof mappings.semrushDomainMonth>;
export type SemrushBacklinksRow = z.infer<typeof mappings.semrushBacklinksMonth>;
export type SemrushKeywordRow = z.infer<typeof mappings.semrushKeywordDay>;

export interface SemrushStreams {
  "semrush/domain_monthly": SemrushDomainRow[];
  "semrush/backlinks_monthly": SemrushBacklinksRow[];
  "semrush/position_tracking": SemrushKeywordRow[];
}

/** The brand's own domain, and the competitors saved on the brand. */
export const SEMRUSH_DOMAIN = "fernhill.example";
export const SEMRUSH_COMPETITORS = ["northbean.example", "copperkettle.example"] as const;
const CAMPAIGN = "1000001_20001";

const DOMAINS = [
  { domain: SEMRUSH_DOMAIN, role: "own" as const, keywords: 1800, links: 9200, score: 34 },
  {
    domain: "northbean.example",
    role: "competitor" as const,
    keywords: 4200,
    links: 21000,
    score: 46,
  },
  {
    domain: "copperkettle.example",
    role: "competitor" as const,
    keywords: 1300,
    links: 6100,
    score: 29,
  },
];

// Tracked keywords: where each sits on average, its monthly search volume and its tags.
const KEYWORDS: readonly [keyword: string, position: number, volume: number, tags: string[]][] = [
  ["coffee subscription", 6, 9900, ["subscription"]],
  ["fresh roasted coffee beans", 9, 4400, ["beans"]],
  ["single origin coffee", 14, 2900, ["beans"]],
  ["espresso beans", 18, 8100, ["beans", "espresso"]],
  ["best pour over coffee", 23, 1600, ["brewing"]],
  ["cold brew coffee beans", 11, 2400, ["beans", "cold brew"]],
  ["coffee gift set", 7, 1300, ["gifts"]],
  ["decaf coffee beans", 31, 3600, ["beans"]],
  ["medium roast coffee", 42, 5400, ["beans"]],
  ["fernhill coffee", 1, 590, ["brand"]],
  ["coffee of the month club", 4, 880, ["subscription"]],
  ["french press coffee", 88, 6600, ["brewing"]],
  // Outside the top 100 on most days.
  ["organic coffee", 120, 12100, ["beans"]],
  ["coffee near me", 140, 40500, []],
];

/** The months of the year as their first days. */
function months(days: readonly string[]): string[] {
  return [...new Set(days.map((d) => `${d.slice(0, 7)}-01`))];
}

/** Click-through by position, roughly, as visibility counts it: a share of the clicks. */
const ctr = (position: number) => (position <= 0 ? 0 : 30 / position);

export function semrushRows(days: readonly string[]): SemrushStreams {
  const domain: SemrushDomainRow[] = [];
  const backlinks: SemrushBacklinksRow[] = [];
  for (const [i, first] of months(days).entries()) {
    for (const d of DOMAINS) {
      const r = rng("semrush-month", d.domain, first);
      const keywords = Math.round(d.keywords * (1 + i * 0.015) * r.jitter(1, 0.03));
      const traffic = Math.round(keywords * 3.4 * demand(first) * r.jitter(1, 0.08));
      domain.push({
        date: first,
        domain: d.domain,
        market: "us",
        role: d.role,
        organicKeywords: keywords,
        organicTraffic: traffic,
        organicTrafficCost: String(Math.round(traffic * 1.35)),
        paidKeywords: d.role === "own" ? r.int(20, 40) : r.int(60, 120),
        paidTraffic: r.int(300, 900),
        paidTrafficCost: String(r.int(400, 1500)),
      });
      backlinks.push({
        date: first,
        domain: d.domain,
        role: d.role,
        backlinks: Math.round(d.links * (1 + i * 0.01) * r.jitter(1, 0.02)),
        referringDomains: Math.round((d.links / 22) * (1 + i * 0.008)),
        authorityScore: d.score + (i >= 8 ? 1 : 0),
      });
    }
  }
  const tracking: SemrushKeywordRow[] = [];
  for (const day of days) {
    for (const [keyword, average, volume, tags] of KEYWORDS) {
      const r = rng("semrush-rank", keyword, day);
      const drift = Math.round(r.jitter(average, 0.15));
      const position = drift >= 1 && drift <= 100 ? drift : null;
      const share = position === null ? 0 : ctr(position);
      tracking.push({
        date: day,
        trackingId: CAMPAIGN,
        keyword,
        tags,
        searchVolume: volume,
        position,
        // Exact decimal strings: to four and two places, without trailing zeros.
        visibility: String(Number(share.toFixed(4))),
        estimatedTraffic: String(Number(((volume / 30) * (share / 100)).toFixed(2))),
        landingUrl:
          position === null ? null : `https://${SEMRUSH_DOMAIN}/${keyword.split(" ").join("-")}`,
      });
    }
  }
  return {
    "semrush/domain_monthly": domain,
    "semrush/backlinks_monthly": backlinks,
    "semrush/position_tracking": tracking,
  };
}
