import { describe, expect, it } from "vitest";
import {
  Controls,
  pickerFilters,
  readControlValues,
  resolveControls,
  writeControlValues,
} from "../src/controls.ts";

const controls = Controls.parse([
  { id: "dates", type: "date_range", default: "last_month", interactive: true },
  { id: "vs", type: "compare", default: "previous_period", interactive: false },
  { id: "platform", type: "filter", dimension: "platform", default: [], interactive: true },
  { id: "funnel", type: "filter", dimension: "funnel", default: ["Top"], interactive: false },
  { id: "name", type: "filter", dimension: "campaign_name", default: [], interactive: false },
]);
const TODAY = "2026-12-09";
const read = (c: unknown) => readControlValues(controls, JSON.stringify(c));

describe("readControlValues", () => {
  it("keeps a viewer's pick for each interactive control, in its shape", () => {
    expect(
      read({ dates: { from: "2026-06-01", to: "2026-06-30" }, platform: ["meta-ads", null] }),
    ).toEqual({
      dates: { from: "2026-06-01", to: "2026-06-30" },
      platform: ["meta-ads", null],
    });
    expect(read({ dates: "last_90_days", platform: [] })).toEqual({
      dates: "last_90_days",
      platform: [],
    });
  });

  it("drops a pick for a locked control, so it can't be changed from the URL", () => {
    expect(read({ vs: "none", funnel: ["Top", "Bottom"], name: ["Anything"] })).toEqual({});
  });

  it("drops unknown ids, malformed picks and unreadable JSON", () => {
    expect(
      read({
        nope: ["x"],
        dates: { from: "1999-01-01", to: "2026-01-01" },
        platform: "meta-ads",
      }),
    ).toEqual({});
    expect(read({ dates: "last_week", platform: ["x", "x"] })).toEqual({});
    expect(read({ platform: Array.from({ length: 201 }, (_, i) => `v${i}`) })).toEqual({});
    expect(readControlValues(controls, "{not json")).toEqual({});
    expect(readControlValues(controls, "[1]")).toEqual({});
    expect(readControlValues(controls, null)).toEqual({});
    expect(readControlValues(controls, '{"__proto__":{"dates":"last_7_days"}}')).toEqual({});
  });
});

describe("writeControlValues", () => {
  it("writes only interactive picks that differ from the default, and reads back the same", () => {
    const picks = { dates: "last_7_days" as const, platform: ["google-ads"], vs: "none" as const };
    const written = writeControlValues(controls, picks);
    expect(written).toBe('{"dates":"last_7_days","platform":["google-ads"]}');
    expect(readControlValues(controls, written)).toEqual({
      dates: "last_7_days",
      platform: ["google-ads"],
    });
    expect(writeControlValues(controls, { dates: "last_month" })).toBeNull();
  });
});

describe("resolveControls", () => {
  it("takes each interactive control's pick, else its default; a locked one its default", () => {
    const resolved = resolveControls(
      controls,
      { dates: "last_7_days", platform: ["meta-ads"] },
      TODAY,
    );
    expect(resolved).toEqual({
      range: { id: "dates", days: { from: "2026-12-02", to: "2026-12-08" } },
      compare: { id: "vs", value: "previous_period" },
      filters: [
        { id: "platform", dimension: "platform", values: ["meta-ads"] },
        { id: "funnel", dimension: "funnel", values: ["Top"] },
        { id: "name", dimension: "campaign_name", values: [] },
      ],
    });
  });

  it("ignores a value for a locked control even if one is passed straight in", () => {
    const resolved = resolveControls(controls, { vs: "none", funnel: [] }, TODAY);
    expect(resolved.compare.value).toBe("previous_period");
    expect(resolved.filters[1]?.values).toEqual(["Top"]);
  });
});

describe("pickerFilters", () => {
  it("reads a picker under every locked filter with values, never its own", () => {
    expect(pickerFilters(controls, "platform")).toEqual([{ dimension: "funnel", values: ["Top"] }]);
    expect(pickerFilters(controls, "funnel")).toEqual([]);
  });
});
