import { describe, expect, it } from "vitest";
import { APP_MODELS } from "../lib/app-models.ts";
import { appsRows, appsRowStatus } from "../lib/app-rows.ts";
import { KIND_ORDER } from "../lib/platform-app-forms.ts";

describe("Apps rows", () => {
  it("list every platform once, by name, each kind of app as one row", () => {
    const rows = appsRows();
    expect(rows.map((r) => r.name)).toEqual([
      "Choozle",
      "CSV file",
      "Google",
      "HubSpot",
      "Klaviyo",
      "LinkedIn",
      "Meta",
      "Shopify",
      "TikTok",
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    for (const kind of KIND_ORDER) expect(rows.find((r) => r.app === kind)?.id).toBe(kind);
  });

  it("put every connector under exactly one row", () => {
    const providers = appsRows().flatMap((r) => r.connectors.map((c) => c.provider));
    expect([...providers].sort()).toEqual(APP_MODELS.map((c) => c.provider).sort());
    expect(
      appsRows()
        .find((r) => r.id === "google")
        ?.connectors.map((c) => c.name),
    ).toEqual([
      "Google Ads",
      "Google Analytics 4",
      "Google Merchant Center",
      "Google Search Console",
      "Google Sheets",
      "YouTube",
    ]);
    const hubspot = appsRows().find((r) => r.id === "hubspot");
    expect(hubspot?.app).toBeUndefined();
    expect(hubspot?.connectors.map((c) => c.provider)).toEqual(["hubspot"]);
  });

  it("say how many apps a platform has, or that it needs none", () => {
    const row = (id: string) => {
      const found = appsRows().find((r) => r.id === id);
      if (!found) throw new Error(id);
      return found;
    };
    expect(appsRowStatus(row("meta"), 0, false)).toEqual({ label: "No app yet", tone: "neutral" });
    expect(appsRowStatus(row("meta"), 1, false)).toEqual({
      label: "1 app set up",
      tone: "success",
    });
    expect(appsRowStatus(row("meta"), 3, true).label).toBe("3 apps set up");
    // The server's own Google client stands in only for Google, and only when there's none.
    expect(appsRowStatus(row("google"), 0, true)).toEqual({
      label: "Server's client",
      tone: "info",
    });
    expect(appsRowStatus(row("google"), 2, true).label).toBe("2 apps set up");
    expect(appsRowStatus(row("meta"), 0, true).label).toBe("No app yet");
    expect(appsRowStatus(row("hubspot"), 0, true)).toEqual({
      label: "Not needed",
      tone: "neutral",
    });
  });
});
