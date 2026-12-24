// Metric templates (ADR 0045, amended at build) on the demo brand: every variant its connections
// allow saves through the builder's own checks as an ordinary custom metric, with every ad platform
// it has ticked, and answers over a month of the demo's data.
import { connect, createCustomMetric, listCustomMetrics, type Connection } from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import {
  brandMetricTemplates,
  checkCustomMetric,
  runQuery,
  templateMetric,
} from "@backcast/semantic";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_WORKSPACE, loadDemo } from "../src/index.ts";

const DEMO_BRAND_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";
// One whole month, so GA4's users (stored per month) answer too.
const FROM = "2026-01-01";
const TO = "2026-01-31";

describe.runIf(adminUrl)("metric templates on the demo brand", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_demo_templates");
    c = connect(db.appUrl, { max: 4 });
    await loadDemo(c, { from: FROM, to: TO });
  }, 300_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("saves every variant the demo can use as a custom metric, and each answers", async () => {
    const fits = await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      brandMetricTemplates(tx, DEMO_BRAND_ID),
    );
    const usable = fits.filter((f) => f.missing.length === 0 && f.missingPlatforms === 0);
    // The demo has Google Ads and Meta Ads, and no HubSpot, Recharge or Omnisend.
    expect(fits.find((f) => f.template.id === "roas_shopify")?.platforms).toEqual([
      "google-ads",
      "meta-ads",
    ]);
    expect(fits.filter((f) => !usable.includes(f)).map((f) => f.template.id)).toEqual([
      "cost_per_lead_hubspot",
      "revenue_per_charge_recharge",
      "revenue_per_sms_omnisend",
      "sms_placed_order_rate_omnisend",
    ]);

    await c.tenant.withWorkspace(DEMO_WORKSPACE.id, async (tx) => {
      for (const { template, platforms } of usable) {
        const built = templateMetric(template, platforms);
        if ("problem" in built) throw new Error(`${template.id}: ${built.problem}`);
        await createCustomMetric(
          tx,
          {
            workspaceId: DEMO_WORKSPACE.id,
            brandId: DEMO_BRAND_ID,
            userId: null,
            metric: built.metric,
          },
          checkCustomMetric,
        );
      }
    });

    const keys = await c.tenant.withWorkspace(DEMO_WORKSPACE.id, async (tx) =>
      (await listCustomMetrics(tx, DEMO_BRAND_ID))
        .filter((m) => usable.some((f) => f.template.id === m.key))
        .map((m) => m.queryKey),
    );
    expect(keys).toHaveLength(usable.length);
    // One source keeps its source in the key; several don't.
    expect(keys).toContain("metric.aov_shopify@shopify");
    expect(keys).toContain("metric.roas_shopify");

    const answer = await c.tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
      runQuery(
        tx,
        { brand_id: DEMO_BRAND_ID, metrics: keys, from: FROM, to: TO, granularity: "total" },
        { now: new Date("2026-03-15T12:00:00Z") },
      ),
    );
    const values = answer.rows[0]?.values ?? {};
    for (const key of keys) {
      // The demo store chose no lead events, so GA4 has no leads: no value, not 0.
      if (key === "metric.cost_per_lead_ga4") expect(values[key] ?? null).toBeNull();
      else expect(Number(values[key]), key).toBeGreaterThan(0);
    }
  }, 300_000);
});
