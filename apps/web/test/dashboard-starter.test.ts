// The Dashboard starter's campaign table asks only for metrics read campaign by campaign: a metric
// with an input that isn't (store revenue, GA4 leads) would show no value on every row.
import { dashboardDefinition } from "@backcast/reporting";
import { getMetric, inputsOf, isRate, resolveInput, REVENUE_SCOPES } from "@backcast/semantic";
import { describe, expect, it } from "vitest";

describe("the Dashboard starter", () => {
  for (const brandType of ["online_store", "lead_generation", "both"] as const) {
    it(`reads its campaign table campaign by campaign, for ${brandType}`, () => {
      const d = dashboardDefinition({ brandType, dimensions: [] });
      const table = d.tabs[0]?.modules.find((m) => m.type === "table");
      if (!table || table.type !== "table") throw new Error("the starter has no table");
      expect(table.rows).toEqual({ breakdown: "campaign_name" });
      for (const key of table.metrics) {
        const metric = getMetric(key);
        if (!metric) throw new Error(`${key} isn't in the catalog`);
        const inputs = isRate(metric) ? inputsOf(metric) : [key];
        for (const input of inputs) {
          for (const scope of REVENUE_SCOPES) {
            // With lead events chosen, so leads are bound and checked for campaigns too.
            const resolved = resolveInput(input, scope, "net", { leadEvents: ["generate_lead"] });
            if (!("bindings" in resolved)) throw new Error(`${input} is unbound`);
            for (const b of resolved.bindings) {
              expect(b.campaignId, `${key} reads ${input} without a campaign`).toBeDefined();
            }
          }
        }
      }
    });
  }
});
