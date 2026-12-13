import { describe, expect, it } from "vitest";
import { checkDefinition } from "../src/definition.ts";
import {
  BRAND_TYPES,
  CORE_STARTERS,
  DASHBOARD_KEY,
  dashboardDefinition,
  defaultStarters,
  STARTERS,
  starterDefinition,
  starterMetrics,
  type StarterContext,
} from "../src/starters.ts";

const contexts: StarterContext[] = BRAND_TYPES.flatMap((brandType) => [
  { brandType, dimensions: [] },
  { brandType, dimensions: ["channel", "region"] },
]);

describe("starters", () => {
  it("each starter saves for every brand type, with or without a channel field", () => {
    for (const ctx of contexts) {
      for (const s of STARTERS) {
        const made = checkDefinition(starterDefinition([s], ctx));
        expect(made, `${s.key} for ${ctx.brandType}`).toMatchObject({ ok: true });
      }
    }
  });

  it("every starter combines into one report with unique ids", () => {
    for (const ctx of contexts) {
      expect(checkDefinition(starterDefinition(STARTERS, ctx))).toMatchObject({ ok: true });
    }
  });

  it("has unique keys, and each tab's id is its key", () => {
    const ctx = contexts[0] as StarterContext;
    expect(new Set(STARTERS.map((s) => s.key)).size).toBe(STARTERS.length);
    for (const s of STARTERS) expect(s.tab(ctx).id).toBe(s.key);
  });

  it("leads with the brand type's results", () => {
    const summary = STARTERS.find((s) => s.key === "summary");
    const headline = (brandType: StarterContext["brandType"]) =>
      summary?.tab({ brandType, dimensions: [] }).modules[0];
    expect(headline("online_store")).toMatchObject({
      metrics: expect.arrayContaining(["revenue"]),
    });
    expect(headline("online_store")).not.toMatchObject({
      metrics: expect.arrayContaining(["leads"]),
    });
    expect(headline("lead_generation")).toMatchObject({
      metrics: expect.arrayContaining(["leads"]),
    });
    expect(headline("lead_generation")).not.toMatchObject({
      metrics: expect.arrayContaining(["revenue"]),
    });
    expect(headline("both")).toMatchObject({
      metrics: expect.arrayContaining(["revenue", "leads"]),
    });
  });

  it("splits by channel only when the brand has a channel field", () => {
    const paid = STARTERS.find((s) => s.key === "paid-media");
    const ids = (dimensions: string[]) =>
      paid?.tab({ brandType: "online_store", dimensions }).modules.map((m) => m.id) ?? [];
    expect(ids([])).not.toContain("paid-media-channels");
    expect(ids(["channel"])).toContain("paid-media-channels");
  });

  it("lists the starters that suit the brand first", () => {
    const keys = (brandType: StarterContext["brandType"]) =>
      CORE_STARTERS.list({ brandType, dimensions: [] }).map((s) => s.key);
    expect(keys("lead_generation").indexOf("leads")).toBeLessThan(
      keys("lead_generation").indexOf("store-sales"),
    );
    expect(keys("online_store").indexOf("store-sales")).toBeLessThan(
      keys("online_store").indexOf("leads"),
    );
    expect(keys("both")).toHaveLength(STARTERS.length);
  });

  it("makes the starters that suit the brand for All starters", () => {
    const keys = defaultStarters({ brandType: "online_store", dimensions: [] }).map((s) => s.key);
    expect(keys).toContain("store-sales");
    expect(keys).not.toContain("leads");
  });

  it("lists each starter's metrics once", () => {
    const paid = STARTERS.find((s) => s.key === "paid-media");
    if (!paid) throw new Error("no paid media starter");
    const metrics = starterMetrics(paid, { brandType: "online_store", dimensions: [] });
    expect(new Set(metrics).size).toBe(metrics.length);
    expect(metrics).toContain("spend");
  });

  it("keeps every result and its cost for each brand type", () => {
    const want = {
      online_store: ["revenue", "orders", "roas", "cost_per_order"],
      lead_generation: ["leads", "cost_per_lead"],
      both: ["revenue", "orders", "leads", "roas", "cost_per_order", "cost_per_lead"],
    } as const;
    for (const brandType of BRAND_TYPES) {
      for (const key of ["summary", "paid-media"]) {
        const tab = STARTERS.find((s) => s.key === key)?.tab({ brandType, dimensions: [] });
        const paid = tab?.modules.filter(
          (m) =>
            m.id.endsWith("-paid") || m.id.endsWith("-headline") || m.id.endsWith("-campaigns"),
        );
        for (const m of paid ?? []) {
          if (key === "summary" && m.id.endsWith("-headline")) continue;
          expect("metrics" in m ? m.metrics : [], `${key} ${m.id} ${brandType}`).toEqual(
            expect.arrayContaining([...want[brandType]]),
          );
        }
      }
    }
  });

  it("makes a Dashboard for every brand type, headline first, not offered in the picker", () => {
    for (const ctx of contexts) {
      const d = dashboardDefinition(ctx);
      expect(checkDefinition(d), ctx.brandType).toMatchObject({ ok: true });
      const [numbers, trend, spend, campaigns, targets] = d.tabs[0]?.modules ?? [];
      expect(numbers).toMatchObject({ type: "kpis", spark: true, targets: true });
      expect(trend).toMatchObject({
        type: "chart",
        width: "two_thirds",
        metrics: [ctx.brandType === "lead_generation" ? "leads" : "revenue"],
      });
      expect(spend).toMatchObject({ chart: "donut", breakdown: "platform", width: "third" });
      expect(campaigns).toMatchObject({ type: "table", rows: { breakdown: "campaign_name" } });
      expect(targets).toMatchObject({ type: "targets", width: "third" });
    }
    expect(STARTERS.map((s) => s.key)).not.toContain(DASHBOARD_KEY);
  });

  it("leaves discounts and returns to the catalog's direction", () => {
    const sales = STARTERS.find((s) => s.key === "store-sales");
    for (const m of sales?.tab({ brandType: "online_store", dimensions: [] }).modules ?? []) {
      expect("directions" in m ? m.directions : undefined).toBeUndefined();
    }
  });
});
