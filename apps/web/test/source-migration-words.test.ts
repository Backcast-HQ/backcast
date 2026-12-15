// How the move to sources (ADR 0042) reads: a module's notice where a metric's sources sit side by
// side, a target's change log, and Backcast's own entries in a report's History.
import { describe, expect, it } from "vitest";
import { historyLabel, historyWhen } from "../lib/report-autosave.ts";
import { offeredBlendText } from "../lib/report-view.ts";
import { targetChangeText } from "../lib/targets.ts";

describe("the move to sources in words", () => {
  it("says which sources a metric added together, or that a rate divided one by another", () => {
    expect(
      offeredBlendText({ metric: "spend", parts: ["spend@google-ads", "spend@meta-ads"] }),
    ).toBe(
      "This was Google Ads and Meta Ads spend added together. Backcast doesn't add sources on its own. Accept the blend on the Fields page to keep the total.",
    );
    expect(offeredBlendText({ metric: "roas", parts: ["spend@meta-ads"] })).toMatch(
      /^This was return on ad spend, one source's numbers divided by another's\. /,
    );
  });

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
      "Backcast found it added Google Ads and Meta Ads together, so it waits for your team to accept a blend or set it on one source.",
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
      "Backcast found its effort's campaigns on Google Ads and Meta Ads: the effort is your team's own blend of them.",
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
