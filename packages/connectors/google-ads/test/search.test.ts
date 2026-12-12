// Search detail (ADR 0035): keywords, search terms, conversion actions by ad group, and search
// impression share.
import { testContext } from "@backcast/connectors-sdk/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { forgetLoginCustomerIds } from "../src/client.ts";
import {
  capSearchTerms,
  chunkWindow,
  connector,
  OTHER,
  type AdGroupActionRow,
  type KeywordRow,
  type SearchShareRow,
  type SearchTermRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

const window = { from: "2026-11-08", to: "2026-12-07" };

function context() {
  const r = replay(recordings as BodyRecording[]);
  const ctx = testContext({
    config: { customerId: "1234567890" },
    credentials: {
      clientId: "demo-client-id.apps.example",
      clientSecret: "demo-client-secret",
      refreshToken: "demo-refresh-token",
      accessToken: "demo-access-token",
    },
    http: r.http,
    accountTimeZone: "America/Chicago",
  });
  return { ctx, requests: r.requests };
}

async function read<Row>(name: string) {
  const stream = connector.streams.find((s) => s.name === name);
  if (!stream) throw new Error(`no stream ${name}`);
  const { ctx, requests } = context();
  const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
  return { rows: rows as unknown as Row[], requests };
}

beforeEach(() => forgetLoginCustomerIds());

const term = (searchTerm: string, costMicros: string, impressions: number, adGroupId = "1") => ({
  date: "2026-12-06",
  campaignId: "9",
  adGroupId,
  kind: "term" as const,
  searchTerm,
  matchType: "BROAD",
  impressions,
  clicks: 1,
  costMicros,
  conversions: "0.1",
  conversionsValue: "0.2",
  allConversions: "0.1",
  allConversionsValue: "0.2",
  currency: "USD",
});

describe("keywords", () => {
  it("reads keywords with their text, match type and status", async () => {
    const { rows } = await read<KeywordRow>("keyword_daily");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      adGroupId: "40000000001",
      criterionId: "70000000001",
      keywordText: "demo widgets",
      matchType: "EXACT",
      costMicros: "9000000",
      allConversions: "3",
    });
    expect(rows[2]).toMatchObject({ matchType: "BROAD", keywordStatus: "PAUSED" });
  });
});

describe("search terms", () => {
  it("reads search terms a week at a time, with Performance Max's per campaign", async () => {
    const { rows, requests } = await read<SearchTermRow>("search_term_daily");
    // 30 days in weeks: five weeks, two queries each.
    expect(requests).toHaveLength(10);
    expect(requests.filter((r) => r.body.includes("campaign_search_term_view"))).toHaveLength(5);
    expect(
      requests
        .filter((r) => r.body.includes("campaign_search_term_view"))
        .every((r) => r.body.includes("campaign.advertising_channel_type = 'PERFORMANCE_MAX'")),
    ).toBe(true);
    expect(rows.map((r) => [r.adGroupId, r.searchTerm, r.matchType])).toEqual([
      ["40000000001", "demo widgets", "EXACT"],
      ["40000000001", "demo widgets", "NEAR_EXACT"],
      ["40000000001", "demo widgets near me", "PHRASE"],
      ["", "demo widget store", "PERFORMANCE_MAX"],
    ]);
  });

  it("splits a window into weeks", () => {
    expect(chunkWindow({ from: "2026-11-08", to: "2026-11-23" }, 7)).toEqual([
      { from: "2026-11-08", to: "2026-11-14" },
      { from: "2026-11-15", to: "2026-11-21" },
      { from: "2026-11-22", to: "2026-11-23" },
    ]);
    expect(chunkWindow({ from: "2026-12-07", to: "2026-12-07" }, 7)).toEqual([
      { from: "2026-12-07", to: "2026-12-07" },
    ]);
  });

  it("keeps the top terms by spend and by impressions, and folds the rest exactly", () => {
    const rows = capSearchTerms(
      [
        term("by spend", "9000000", 1),
        term("by impressions", "0", 900),
        term("tail a", "100000", 5),
        term("tail b", "200000", 6),
        // Another ad group's day is capped on its own.
        term("other group", "1", 1, "2"),
      ],
      1,
    );
    expect(rows.map((r) => [r.adGroupId, r.kind, r.searchTerm])).toEqual([
      ["1", "term", "by spend"],
      ["1", "term", "by impressions"],
      ["1", "other", OTHER],
      ["2", "term", "other group"],
    ]);
    expect(rows[2]).toMatchObject({
      matchType: "",
      impressions: 11,
      clicks: 2,
      costMicros: "300000",
      conversions: "0.2",
      allConversionsValue: "0.4",
    });
  });

  it("folds a term too long to keep, or one spelled like the fold, whatever it spent", () => {
    const rows = capSearchTerms([
      term("x".repeat(1001), "5000000", 50),
      term(OTHER, "1", 1),
      // 700 characters, but 2,100 bytes: too long for a row key.
      term("検".repeat(700), "4000000", 40),
    ]);
    expect(rows).toEqual([
      expect.objectContaining({ kind: "other", searchTerm: OTHER, impressions: 91 }),
    ]);
  });

  it("folds terms that rank on neither spend nor impressions, losing nothing", () => {
    const rows = capSearchTerms([term("a", "0", 0), term("b", "0", 0)], 1);
    // Neither ranks on spend or impressions, so both fold: nothing is lost either way.
    expect(rows).toEqual([expect.objectContaining({ kind: "other", impressions: 0 })]);
  });
});

describe("conversion actions by ad group", () => {
  it("reads all and primary conversions per ad group and action", async () => {
    const { rows } = await read<AdGroupActionRow>("ad_group_action_daily");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      adGroupId: "40000000001",
      conversionActionCategory: "PURCHASE",
      conversions: "3.5",
      primaryConversions: "3.5",
    });
    expect(rows[1]).toMatchObject({ conversions: "1", primaryConversions: "0" });
  });
});

describe("search impression share", () => {
  it("reads campaign and ad group shares on the Search network, and skips rows with none", async () => {
    const { rows, requests } = await read<SearchShareRow>("search_share_daily");
    expect(requests.every((r) => r.body.includes("segments.ad_network_type = 'SEARCH'"))).toBe(
      true,
    );
    expect(rows).toEqual([
      {
        date: "2026-12-05",
        campaignId: "20000000001",
        adGroupId: "",
        impressions: 1100,
        searchImpressionShare: "0.55",
        budgetLostShare: "0.15",
        rankLostShare: "0.3",
      },
      {
        date: "2026-12-06",
        campaignId: "20000000001",
        adGroupId: "",
        impressions: 1000,
        searchImpressionShare: "0.0999",
        budgetLostShare: "0",
        rankLostShare: "0.9001",
      },
      {
        date: "2026-12-05",
        campaignId: "20000000001",
        adGroupId: "40000000001",
        impressions: 800,
        searchImpressionShare: "0.64",
        budgetLostShare: "0",
        rankLostShare: "0.36",
      },
    ]);
  });
});
