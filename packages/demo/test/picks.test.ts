// The demo's picked fields (ADR 0044): cut from its own standard rows, so each pick's values add up
// to the standard totals exactly, and shaped as the SDK lands them.
import { landPickedRows, readUnits } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import { generateDemo } from "../src/generate.ts";
import { DEMO_PICKS, demoFieldPicks, formRows, networkRows, quoteRows } from "../src/picks.ts";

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

  it("gives each sign-up a quote, the same total by form as on its own pick", () => {
    const quote = (rows: readonly { metric: string; value: string }[]) =>
      Math.round(
        sum(rows.filter((r) => r.metric === "customEvent:quote_value").map((r) => r.value)) * 100,
      );
    const signUps = sum(events.filter((e) => e.eventName === "sign_up").map((e) => e.eventCount));
    expect(signUps).toBeGreaterThan(0);
    expect(quote(quoteRows(events))).toBe(signUps * 4_000);
    expect(quote(formRows(events))).toBe(signUps * 4_000);
    // Its own rows are by the event family's base dimensions, as a picked metric lands.
    expect(Object.keys(quoteRows(events)[0]?.dims ?? {}).sort()).toEqual([
      "eventName",
      "sessionDefaultChannelGroup",
    ]);
  });

  it("lands through the SDK's checks", () => {
    for (const [provider, rows] of [
      ["ga4", [...formRows(events), ...quoteRows(events)]],
      ["google-ads", networkRows(campaigns)],
    ] as const) {
      const units = readUnits([DEMO_PICKS[provider].family], demoFieldPicks(provider));
      const dates = rows.map((r) => r.date).sort();
      const window = { from: dates[0] as string, to: dates.at(-1) as string };
      expect(() => landPickedRows(units, window, rows)).not.toThrow();
    }
  });
});
