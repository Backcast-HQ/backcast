// The demo's picked fields (ADR 0044): cut from its own standard rows, so each pick's values add up
// to the standard totals exactly, and shaped as the SDK lands them.
import { landPickedRows, readUnits } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import { generateDemo } from "../src/generate.ts";
import { DEMO_PICKS, formRows, networkRows } from "../src/picks.ts";

const sum = (values: readonly (string | number)[]) =>
  values.reduce<number>((n, v) => n + Number(v), 0);

describe("the demo's picks", () => {
  const data = generateDemo();
  const events = data.streams["ga4/events_daily"];
  const campaigns = data.streams["google-ads/campaign_performance_daily"];

  it("splits GA4's events by form without losing one", () => {
    const rows = formRows(events);
    const counts = rows.filter((r) => r.metric === "eventCount");
    expect(sum(counts.map((r) => r.value))).toBe(sum(events.map((e) => e.eventCount)));
    // Sign-ups have a form; every other event has none.
    expect(new Set(counts.map((r) => r.dims["customEvent:form_id"]))).toEqual(
      new Set(["newsletter_footer", "wholesale_inquiry", "contact_us", null]),
    );
  });

  it("splits Google Ads' clicks and spend by network without losing a cent", () => {
    const rows = networkRows(campaigns);
    const of = (metric: string) => rows.filter((r) => r.metric === metric).map((r) => r.value);
    expect(sum(of("metrics.clicks"))).toBe(sum(campaigns.map((c) => c.clicks)));
    const cents = Math.round(sum(of("metrics.cost_micros")) * 100);
    expect(cents).toBe(sum(campaigns.map((c) => Math.round(Number(c.costMicros) / 10_000))));
  });

  it("lands through the SDK's checks", () => {
    for (const [provider, rows] of [
      ["ga4", formRows(events)],
      ["google-ads", networkRows(campaigns)],
    ] as const) {
      const { family, fields } = DEMO_PICKS[provider];
      const key = fields.map((f) => f.id).join("|");
      const units = readUnits([family], [{ key, fields: fields.map(({ key: _k, ...f }) => f) }]);
      const dates = rows.map((r) => r.date).sort();
      const window = { from: dates[0] as string, to: dates.at(-1) as string };
      expect(() => landPickedRows(units, window, rows)).not.toThrow();
    }
  });
});
