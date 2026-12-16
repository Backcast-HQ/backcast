// How what the move to sources (ADR 0042) left behind reads: a target's change log, and Backcast's
// own entries in a report's History.
import { describe, expect, it } from "vitest";
import { historyLabel, historyWhen } from "../lib/report-autosave.ts";
import { pickAMetric } from "../lib/report-run.ts";
import { targetChangeText } from "../lib/targets.ts";

describe("a module saved with a metric that names no source (ADR 0045)", () => {
  it("says to pick a metric, naming it", () => {
    expect(pickAMetric({ spend: ["spend@google-ads", "spend@meta-ads"] })).toBe(
      "Pick a metric: Spend names no source. Edit the report and pick it on its source, or a custom metric.",
    );
    expect(pickAMetric({ spend: [], roas: [] })).toMatch(
      /^Pick a metric: Spend and .+ name no source\./,
    );
    expect(pickAMetric(undefined)).toBe(
      "Pick a metric: edit the report and pick each metric on its source.",
    );
  });
});

describe("the move to sources in words", () => {
  it("names who changed what a target reads", () => {
    const backcast = { byBackcast: true, changedBy: null };
    expect(
      targetChangeText({
        ...backcast,
        detail: { action: "source", from: "revenue", to: "revenue@shopify" },
      }),
    ).toBe("Backcast set it on the one source it read: Revenue · Shopify.");
    expect(
      targetChangeText({
        ...backcast,
        detail: {
          action: "waiting",
          metric: "spend",
          sources: ["google-ads", "meta-ads"],
          offer: "total_ad_spend",
        },
      }),
    ).toBe(
      "Backcast found it added Google Ads and Meta Ads together, so it waits for your team to set it on one source or a custom metric.",
    );
    expect(
      targetChangeText({
        byBackcast: false,
        changedBy: "Ana",
        detail: { action: "blend", from: "spend", to: "blend.total_ad_spend" },
      }),
    ).toBe("Ana pointed it at the blend Total ad spend.");
    expect(
      targetChangeText({
        ...backcast,
        detail: { action: "effort", metric: "spend", sources: ["google-ads", "meta-ads"] },
      }),
    ).toBe(
      "Backcast found its effort's campaigns on Google Ads and Meta Ads: the effort adds them together, as your team linked them.",
    );
  });

  it("calls Backcast's report entries its own, never a removed member's", () => {
    const entry = {
      version: 2,
      restoredFrom: null,
      savedBy: null,
      savedAt: "2026-12-01T12:00:00Z",
      byBackcast: true,
    };
    expect(historyLabel(entry)).toBe("Metrics by source: version 2 published");
    expect(historyLabel({ ...entry, version: null })).toBe("Metrics by source: draft updated");
    expect(historyWhen(entry, "en-US", "UTC")).toBe("Dec 1, 2026, 12:00 PM by Backcast");
  });
});
