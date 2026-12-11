import { describe, expect, it } from "vitest";
import { checkDefinition, keepDefaults, keepsToLock, type ReportDefinition } from "../src/index.ts";

const locked: ReportDefinition = {
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
    { id: "platform", type: "filter", dimension: "platform", default: [], interactive: true },
  ],
  tabs: [
    {
      id: "overview",
      name: "Overview",
      modules: [{ id: "kpis", type: "kpis", metrics: ["spend", "clicks"] }],
    },
  ],
};

describe("keepsToLock", () => {
  it("lets the controls' starting values change, in any key order", () => {
    const next = {
      tabs: locked.tabs,
      version: 1 as const,
      controls: [
        {
          id: "range",
          type: "date_range" as const,
          default: "last_30_days" as const,
          interactive: true,
        },
        { id: "compare", type: "compare" as const, default: "none" as const, interactive: true },
        {
          interactive: true,
          default: ["meta"],
          dimension: "platform",
          type: "filter" as const,
          id: "platform",
        },
      ],
    };
    expect(checkDefinition(next).ok).toBe(true);
    expect(keepsToLock(locked, next)).toBe(true);
  });

  it("refuses anything else: a module, a tab's name, a control's other settings", () => {
    const tab = locked.tabs[0];
    if (!tab) throw new Error("no tab");
    expect(
      keepsToLock(locked, {
        ...locked,
        tabs: [{ ...tab, modules: [{ id: "kpis", type: "kpis", metrics: ["spend"] }] }],
      }),
    ).toBe(false);
    expect(keepsToLock(locked, { ...locked, tabs: [{ ...tab, name: "Renamed" }] })).toBe(false);
    expect(
      keepsToLock(locked, {
        ...locked,
        controls: locked.controls.map((c) => (c.id === "range" ? { ...c, interactive: false } : c)),
      }),
    ).toBe(false);
    expect(keepsToLock(locked, { ...locked, controls: locked.controls.slice(0, 2) })).toBe(false);
  });
});

describe("keepDefaults", () => {
  const mine: ReportDefinition = {
    ...locked,
    controls: [
      { id: "range", type: "date_range", default: "last_7_days", interactive: true },
      { id: "compare", type: "compare", default: "none", interactive: true },
      {
        id: "platform",
        type: "filter",
        dimension: "campaign_name",
        default: ["x"],
        interactive: true,
      },
    ],
  };

  it("keeps the report's starting values for controls that stayed the same", () => {
    const merged = keepDefaults(locked, mine);
    expect(merged.controls.map((c) => c.default)).toEqual(["last_7_days", "none", []]);
    expect(keepsToLock(locked, merged)).toBe(true);
  });

  it("takes the template's when the merge wouldn't pass the checks", () => {
    const bad = {
      ...mine,
      controls: [
        { id: "range", type: "date_range", default: "not a range", interactive: true },
        ...mine.controls.slice(1),
      ],
    } as unknown as ReportDefinition;
    expect(keepDefaults(locked, bad)).toEqual(locked);
  });
});
