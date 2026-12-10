import { checkDefinition, headlineMetrics } from "@backcast/reporting";
import { OVERVIEW_TILES } from "../lib/overview.ts";
import { describe, expect, it } from "vitest";
import {
  START_ALL,
  START_BLANK,
  monthlyDefinition,
  startChoices,
  startDefinition,
  starterTabs,
} from "../lib/report-start.ts";

const store = { brandType: "online_store" as const, dimensions: [] };
const leads = { brandType: "lead_generation" as const, dimensions: [] };

describe("starting a report", () => {
  it("offers blank, all starters, then each starter, suited ones first", () => {
    const keys = startChoices(store, new Set()).map((c) => c.key);
    expect(keys.slice(0, 2)).toEqual([START_BLANK, START_ALL]);
    expect(keys.indexOf("store-sales")).toBeLessThan(keys.indexOf("leads"));
  });

  it("says which starters the brand's connections can't fill", () => {
    const choices = startChoices(store, new Set(["shopify", "ga4"]));
    const by = (key: string) => choices.find((c) => c.key === key);
    expect(by("store-sales")?.missing).toBeUndefined();
    expect(by("site-traffic")?.missing).toBeUndefined();
    expect(by("summary")?.missing).toBeUndefined();
    expect(by("paid-media")?.missing).toBe(
      "Needs Google Ads or Meta Ads or TikTok Ads, which this brand doesn't have yet.",
    );
    expect(by("organic-search")?.missing).toContain("Google Search Console");
  });

  it("names the starters All makes for the brand's type", () => {
    const all = startChoices(leads, new Set()).find((c) => c.key === START_ALL);
    expect(all?.description).toContain("Leads");
    expect(all?.description).not.toContain("Store sales");
  });

  it("makes a definition that saves, with the starter as its template key", () => {
    for (const key of [START_BLANK, START_ALL, "summary", "paid-media", "leads"]) {
      const made = startDefinition(key, leads);
      expect(made, key).not.toBeNull();
      expect(checkDefinition(made?.definition).ok, key).toBe(true);
    }
    expect(startDefinition(START_BLANK, store)?.templateKey).toBeNull();
    expect(startDefinition(START_ALL, store)?.templateKey).toBe("all-starters");
    expect(startDefinition("email", store)?.templateKey).toBe("email");
    expect(startDefinition(START_ALL, store)?.definition.tabs.map((t) => t.id)).toContain(
      "store-sales",
    );
  });

  it("refuses a key that isn't a choice", () => {
    expect(startDefinition("nope", store)).toBeNull();
  });

  it("gives the builder each starter's tab", () => {
    const tabs = starterTabs(store);
    expect(tabs.map((t) => t.key)).toContain("paid-media");
    expect(tabs.find((t) => t.key === "paid-media")?.tab.modules.length).toBeGreaterThan(0);
  });

  it("warns on a starter that reads any connection only when the brand has none", () => {
    const summary = (has: string[]) =>
      startChoices(store, new Set(has)).find((c) => c.key === "summary")?.missing;
    expect(summary([])).toBe("Needs a connection, which this brand doesn't have yet.");
    expect(summary(["klaviyo"])).toBeUndefined();
  });

  it("lists each starter's metrics by label", () => {
    const email = startChoices(store, new Set()).find((c) => c.key === "email");
    expect(email?.metrics).toContain("Open rate");
  });

  it("saves the monthly report set to its month, still changeable", () => {
    const d = monthlyDefinition(store, "2026-02");
    expect(checkDefinition(d).ok).toBe(true);
    expect(d?.controls.find((c) => c.type === "date_range")).toMatchObject({
      default: { from: "2026-02-01", to: "2026-02-28" },
      interactive: true,
    });
    expect(d?.tabs.map((t) => t.id)).toEqual(["monthly"]);
  });

  it("heads the monthly report with the Overview's tiles", () => {
    for (const t of ["online_store", "lead_generation", "both"] as const) {
      expect(headlineMetrics(t)).toEqual([...OVERVIEW_TILES[t]]);
    }
  });
});
