import { describe, expect, it } from "vitest";
import { APP_MODELS, appModels, connectorsUsing } from "../lib/app-models.ts";
import { PROVIDERS } from "../lib/connectors.ts";
import { KIND_ORDER } from "../lib/platform-app-forms.ts";

describe("app models", () => {
  it("cover every connector once, by the name the connection picker uses", () => {
    expect(APP_MODELS.map((c) => [c.provider, c.name])).toEqual(
      PROVIDERS.map((p) => [p.id, p.name]),
    );
  });

  it("give each connector at least one way in, each with words", () => {
    for (const c of APP_MODELS) {
      expect(c.models.length, c.provider).toBeGreaterThan(0);
      for (const m of c.models) {
        expect(m.title.trim(), c.provider).not.toBe("");
        expect(m.guidance.trim(), c.provider).not.toBe("");
      }
    }
  });

  it("name an app the Apps page offers exactly where the way in signs in through one", () => {
    for (const c of APP_MODELS) {
      for (const m of c.models) {
        const signsIn = m.kind === "agency-app" || m.kind === "brand-app";
        expect(m.app !== undefined, `${c.provider}: ${m.title}`).toBe(signsIn);
        if (m.app) expect(KIND_ORDER).toContain(m.app);
      }
    }
  });

  it("recommend an app for every brand wherever the platform has one", () => {
    for (const c of APP_MODELS) {
      const agency = c.models.findIndex((m) => m.kind === "agency-app");
      if (agency >= 0) expect(agency, c.provider).toBe(0);
    }
    expect(appModels("klaviyo")?.models.map((m) => m.kind)).toEqual(["agency-app", "key"]);
    expect(appModels("hubspot")?.models.map((m) => m.kind)).toEqual(["key", "token"]);
  });

  it("say which connectors each kind of app serves", () => {
    expect(connectorsUsing("google")).toEqual([
      "Google Ads",
      "Google Analytics 4",
      "Google Merchant Center",
      "Google Search Console",
      "Google Sheets",
      "YouTube",
    ]);
    expect(connectorsUsing("shopify")).toEqual(["Shopify"]);
    expect(connectorsUsing("klaviyo")).toEqual(["Klaviyo"]);
    for (const kind of KIND_ORDER) expect(connectorsUsing(kind).length, kind).toBeGreaterThan(0);
  });
});
