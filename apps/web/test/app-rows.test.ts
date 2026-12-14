import { describe, expect, it } from "vitest";
import { APP_MODELS } from "../lib/app-models.ts";
import { appsRowDetail, appsRows, appsRowStatus, visibilityNote } from "../lib/app-rows.ts";
import { ConnectorVisibilityForm, KIND_ORDER } from "../lib/platform-app-forms.ts";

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

  it("name each hidden connector as hidden on its row", () => {
    const google = appsRows().find((r) => r.id === "google");
    if (!google) throw new Error("google");
    expect(appsRowDetail(google, new Set())).toBe(
      "For Google Ads, Google Analytics 4, Google Merchant Center, Google Search Console, Google Sheets, YouTube",
    );
    expect(appsRowDetail(google, new Set(["youtube", "hubspot"]))).toBe(
      "For Google Ads, Google Analytics 4, Google Merchant Center, Google Search Console, Google Sheets, YouTube (hidden)",
    );
  });

  it("say plainly that hiding a connector leaves its connections alone", () => {
    expect(visibilityNote(true, 0)).toBe("Offered when adding a connection.");
    expect(visibilityNote(true, 2)).toBe(
      "Offered when adding a connection. Hiding it leaves its 2 connections syncing and showing everywhere.",
    );
    expect(visibilityNote(false, 0)).toBe("Hidden from Add a connection.");
    expect(visibilityNote(false, 1)).toBe(
      "Hidden from Add a connection. Its 1 connection keeps syncing and showing everywhere.",
    );
    expect(visibilityNote(false, 3)).toBe(
      "Hidden from Add a connection. Its 3 connections keep syncing and showing everywhere.",
    );
  });

  it("take a visibility change only for a connector Backcast has", () => {
    const form = { slug: "demo", provider: "hubspot", shown: "off" };
    expect(ConnectorVisibilityForm.safeParse(form).success).toBe(true);
    expect(ConnectorVisibilityForm.safeParse({ ...form, provider: "nope" }).success).toBe(false);
    expect(ConnectorVisibilityForm.safeParse({ ...form, shown: "maybe" }).success).toBe(false);
  });
});
