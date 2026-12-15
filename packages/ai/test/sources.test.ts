// The number check with metrics by source (ADR 0042): Backcast never adds sources together on its
// own, so a number made by adding them is flagged however it traces, and a team's blend is stated
// only as the team's blend, by its label, with the sources of its parts.
import { describe, expect, it } from "vitest";
import { checkNumbers } from "../src/check.ts";
import { compute, type ComputeInput } from "../src/compute.ts";
import { crosses, namesBlend, sourceFacts } from "../src/sources.ts";

const totalAdSpend = {
  key: "blend.total_ad_spend",
  id: "9c0e6d1a-1111-4a3b-8c2d-000000000009",
  label: "Total ad spend",
  direction: "neutral",
  definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
  template_key: "total-ad-spend",
  archived_at: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

// A query_metrics answer for a blend and two sources, as the semantic layer gives it.
const blendQuery = {
  rows: [
    {
      from: "2026-11-01",
      to: "2026-11-30",
      values: { "blend.total_ad_spend": "230", "revenue@shopify": "1150.5" },
      parts: { "blend.total_ad_spend": { "spend@google-ads": "150", "spend@meta-ads": "80" } },
    },
  ],
  meta: {
    complete_through: "2026-12-14",
    blends: [totalAdSpend],
    sources: [
      { key: "google-ads", name: "Google Ads", connections: [] },
      { key: "meta-ads", name: "Meta Ads", connections: [] },
      { key: "shopify", name: "Shopify", connections: [] },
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

describe("a team's blend", () => {
  it("is stated as the team's blend, by its label, with its parts' sources", () => {
    expect(
      flags(
        'The team\'s blend "Total ad spend" was $230 in November: Google Ads $150 and Meta Ads $80.',
        [blendQuery],
      ),
    ).toEqual([]);
  });

  it("is flagged when the answer doesn't call it a blend, or leaves out a part's source", () => {
    expect(flags("Ad spend was $230 in November.", [blendQuery])).toEqual([
      ["$230", "blend_unnamed"],
    ]);
    // Its label, but not that it's a blend.
    expect(flags("Total ad spend was $230.", [blendQuery])).toEqual([["$230", "blend_unnamed"]]);
    // A blend, but only one part's source.
    expect(flags("The Total ad spend blend was $230, with Meta Ads $80.", [blendQuery])).toEqual([
      ["$230", "blend_unnamed"],
    ]);
    // Each part's own number is its source's, and needs no more.
    expect(flags("Google Ads spent $150 and Meta Ads $80.", [blendQuery])).toEqual([]);
  });

  it("names a part's source by the key when the results don't name it", () => {
    const unnamed = { ...blendQuery, meta: { ...blendQuery.meta, sources: [] } };
    expect(
      flags("The Total ad spend blend: $230, from google-ads and meta ads.", [unnamed]),
    ).toEqual([]);
  });

  it("carries through compute: a change in a blend is still the blend's", () => {
    const earlier = {
      ...blendQuery,
      rows: [{ ...blendQuery.rows[0], values: { "blend.total_ad_spend": "200" } }],
    };
    const change = run("percent_change", ["200", "230"]);
    expect(flags("Ad spend rose 15%.", [blendQuery, earlier], [change])).toEqual([
      ["15%", "blend_unnamed"],
    ]);
    expect(
      flags(
        "The Total ad spend blend (Google Ads and Meta Ads) rose 15%.",
        [blendQuery, earlier],
        [change],
      ),
    ).toEqual([]);
  });

  it("reads a blend target's value, and its parts from target_pacing", () => {
    const pacing = {
      today: "2026-12-15",
      targets: [
        {
          id: "9c0e6d1a-1111-4a3b-8c2d-000000000010",
          metric: "blend.total_ad_spend",
          value: "250",
          label: "Total ad spend",
          blend: {
            key: "blend.total_ad_spend",
            label: "Total ad spend",
            definition: totalAdSpend.definition,
            parts: [
              { key: "spend@google-ads", side: "parts", label: "Spend · Google Ads" },
              { key: "spend@meta-ads", side: "parts", label: "Spend · Meta Ads" },
            ],
          },
          pacing: {
            measured: true,
            actual: "230",
            target: "250",
            parts: [
              { key: "spend@google-ads", value: "150" },
              { key: "spend@meta-ads", value: "80" },
            ],
          },
        },
      ],
    };
    expect(flags("Spend is $230 of its $250 target.", [pacing])).toEqual([
      ["$230", "blend_unnamed"],
      ["$250", "blend_unnamed"],
    ]);
    expect(
      flags(
        'The team\'s "Total ad spend" blend is $230 of its $250 target: Google Ads $150, Meta Ads $80.',
        [pacing],
      ),
    ).toEqual([]);
  });
});

describe("adding sources", () => {
  it("flags a sum of different sources, however it's worded", () => {
    const sum = run("sum", ["150", "80"]);
    expect(flags("Ad spend was $230 in all.", [sourcedQuery], [sum])).toEqual([
      ["$230", "adds_sources"],
    ]);
    // Calling it a blend doesn't make it the team's.
    expect(flags("The blend of Google Ads and Meta Ads was $230.", [sourcedQuery], [sum])).toEqual([
      ["$230", "adds_sources"],
    ]);
    // And a step built on it is flagged too.
    const share = run("share", ["80", sum.result]);
    expect(flags("Meta Ads was 34.8% of it.", [sourcedQuery], [sum, share])).toEqual([
      ["34.8%", "adds_sources"],
    ]);
  });

  it("flags a rate made of two sources' different metrics", () => {
    const roas = run("ratio", ["1150.5", "80"]);
    expect(flags("ROAS was 14.4x.", [blendQuery, sourcedQuery], [roas])).toEqual([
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
  it("reads blends and source names from every shape the tools give", () => {
    const facts = sourceFacts([
      blendQuery,
      {
        blends: [
          {
            key: "blend.mer",
            label: "Whole-store ROAS (MER)",
            definition: {
              kind: "ratio",
              numerator: ["revenue@shopify"],
              denominator: ["spend@tiktok-ads"],
              multiplier: 1,
            },
            parts: [{ key: "spend@tiktok-ads", side: "denominator", label: "Spend · TikTok Ads" }],
          },
        ],
      },
    ]);
    expect(facts.blends.get("blend.mer")?.parts).toEqual(["revenue@shopify", "spend@tiktok-ads"]);
    expect(facts.names.get("meta-ads")).toBe("Meta Ads");
    expect(facts.names.get("tiktok-ads")).toBe("TikTok Ads");
    expect(
      namesBlend(
        "The MER blend, Whole-store ROAS (MER), of Shopify and TikTok Ads",
        "blend.mer",
        facts,
      ),
    ).toBe(true);
    expect(
      namesBlend("Whole-store ROAS (MER) from Shopify and TikTok Ads", "blend.mer", facts),
    ).toBe(false);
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
    // A blend's value reads its parts: a part's share of it is one source's.
    expect(crosses("share", [meta, new Set(["spend@google-ads", "spend@meta-ads"])])).toBe(false);
  });
});
