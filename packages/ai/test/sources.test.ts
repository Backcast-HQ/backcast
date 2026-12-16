// The number check with metrics by source (ADR 0042): Backcast never adds sources together on its
// own, so a number made by adding them is flagged however it traces. A team's custom metric may
// read several sources (ADR 0045): its number is the team's, stated as it comes.
import { describe, expect, it } from "vitest";
import { checkNumbers } from "../src/check.ts";
import { compute, type ComputeInput } from "../src/compute.ts";
import { crosses, readsOf, readsSource } from "../src/sources.ts";

// A query_metrics answer for a team's custom metric across sources and one source's metric.
const customQuery = {
  rows: [
    {
      from: "2026-11-01",
      to: "2026-11-30",
      values: { "metric.paid_spend": "230", "revenue@shopify": "1150.5" },
    },
  ],
  meta: {
    complete_through: "2026-12-14",
    metrics: [
      {
        key: "metric.paid_spend",
        id: "9c0e6d1a-1111-4a3b-8c2d-000000000009",
        label: "Paid spend",
        unit: "currency",
        direction: "neutral",
        source: null,
        sources: ["google-ads", "meta-ads"],
        definition: {
          kind: "calculated",
          op: "add",
          left: { kind: "metric", key: "spend@google-ads" },
          right: { kind: "metric", key: "spend@meta-ads" },
        },
        archived_at: null,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ],
  },
};
// The same sources asked for one by one.
const sourcedQuery = {
  rows: [
    {
      from: "2026-11-01",
      to: "2026-11-30",
      values: { "spend@google-ads": "150", "spend@meta-ads": "80", "clicks@meta-ads": "40" },
    },
  ],
  meta: { complete_through: "2026-12-14" },
};

const run = (op: ComputeInput["op"], values: string[]) => {
  const input = { op, values };
  const out = compute(input);
  if (!out.ok) throw new Error(out.error);
  return { input, result: out.result };
};
const check = (
  text: string,
  results: unknown[],
  computes: { input: ComputeInput; result: string }[] = [],
) => checkNumbers({ text, typed: [], results, computes });
const flags = (...args: Parameters<typeof check>) =>
  check(...args).flagged.map((f) => [f.text, f.reason ?? "untraced"]);

describe("a team's custom metric across sources", () => {
  it("is stated as it comes: the team added the sources, not Backcast", () => {
    expect(flags("The team's Paid spend metric was $230 in November.", [customQuery])).toEqual([]);
    expect(flags("Paid spend was $230.", [customQuery])).toEqual([]);
  });

  it("carries through compute without counting as adding sources", () => {
    const earlier = {
      ...customQuery,
      rows: [{ ...customQuery.rows[0], values: { "metric.paid_spend": "200" } }],
    };
    const change = run("percent_change", ["200", "230"]);
    expect(flags("Paid spend rose 15%.", [customQuery, earlier], [change])).toEqual([]);
  });
});

describe("adding sources", () => {
  it("flags a sum of different sources, however it's worded", () => {
    const sum = run("sum", ["150", "80"]);
    expect(flags("Ad spend was $230 in all.", [sourcedQuery], [sum])).toEqual([
      ["$230", "adds_sources"],
    ]);
    // Calling it a custom metric doesn't make it the team's.
    expect(
      flags("The custom metric of Google Ads and Meta Ads was $230.", [sourcedQuery], [sum]),
    ).toEqual([["$230", "adds_sources"]]);
    // And a step built on it is flagged too.
    const share = run("share", ["80", sum.result]);
    expect(flags("Meta Ads was 34.8% of it.", [sourcedQuery], [sum, share])).toEqual([
      ["34.8%", "adds_sources"],
    ]);
  });

  it("flags a rate made of two sources' different metrics", () => {
    const roas = run("ratio", ["1150.5", "80"]);
    expect(flags("ROAS was 14.4x.", [customQuery, sourcedQuery], [roas])).toEqual([
      ["14.4x", "adds_sources"],
    ]);
  });

  it("lets one source's numbers, and one metric across sources, be compared", () => {
    const ctrish = run("ratio", ["40", "80"]); // Meta's clicks over Meta's spend: one source.
    const versus = run("ratio", ["150", "80"]); // Google's spend against Meta's: one metric.
    const gap = run("difference", ["150", "80"]);
    expect(
      flags(
        "Meta Ads: 0.5 clicks per dollar. Google Ads spent 1.875x Meta Ads, $70 more.",
        [sourcedQuery],
        [ctrish, versus, gap],
      ),
    ).toEqual([]);
  });

  it("leaves a sum alone when its inputs could be one source", () => {
    // 80 is Meta's spend, and also a plain number another tool gave: it may not be a source.
    const sum = run("sum", ["150", "80"]);
    expect(flags("$230 in all.", [sourcedQuery, { count: 80 }], [sum])).toEqual([]);
  });
});

describe("sources helpers", () => {
  it("reads a sourced key as its one source, and a custom metric across sources as no one's", () => {
    expect(readsSource("spend@meta-ads")).toBe(true);
    expect(readsSource("metric.paid_spend")).toBe(true);
    expect(readsSource("blend.total_ad_spend")).toBe(false);
    expect(readsOf("spend@meta-ads")).toEqual(new Set(["spend@meta-ads"]));
    expect(readsOf("metric.paid_spend")).toBeNull();
  });

  it("says which steps add sources", () => {
    const meta = new Set(["spend@meta-ads"]);
    const google = new Set(["spend@google-ads"]);
    const shopify = new Set(["revenue@shopify"]);
    expect(crosses("sum", [meta, google])).toBe(true);
    expect(crosses("sum", [meta, new Set(["clicks@meta-ads"])])).toBe(false);
    expect(crosses("ratio", [shopify, meta])).toBe(true);
    expect(crosses("ratio", [google, meta])).toBe(false);
    expect(crosses("difference", [shopify, meta])).toBe(false);
    // A value that reads several sources: a part's share of it is one source's.
    expect(crosses("share", [meta, new Set(["spend@google-ads", "spend@meta-ads"])])).toBe(false);
  });
});
