import { checkDefinition, MAX_TABS, type KpisModule } from "@backcast/reporting";
import { describe, expect, it } from "vitest";
import {
  addFilterControl,
  addTab,
  blankModule,
  canAddTab,
  idsIn,
  mintId,
  moveModule,
  moveTab,
  newDefinition,
  putControl,
  putModule,
  removeControl,
  removeModule,
  removeTab,
  renameTab,
} from "../lib/report-edit.ts";

const kpis = (id: string): KpisModule => ({
  id,
  type: "kpis",
  metrics: ["spend"],
});

describe("report edits", () => {
  it("starts a report that can be saved", () => {
    expect(checkDefinition(newDefinition()).ok).toBe(true);
  });

  it("mints ids from words, numbered past those taken", () => {
    expect(mintId("Paid media!", new Set())).toBe("paid-media");
    expect(mintId("Paid media", new Set(["paid-media", "paid-media-2"]))).toBe("paid-media-3");
    expect(mintId("***", new Set())).toBe("item");
    expect(mintId("x".repeat(60), new Set())).toHaveLength(30);
  });

  it("adds, renames, moves and removes tabs, keeping one", () => {
    let d = newDefinition();
    const added = addTab(d, "Paid media");
    d = added.definition;
    expect(added.id).toBe("paid-media");
    expect(d.tabs.map((t) => t.id)).toEqual(["overview", "paid-media"]);
    d = moveTab(d, "paid-media", -1);
    expect(d.tabs.map((t) => t.id)).toEqual(["paid-media", "overview"]);
    d = moveTab(d, "paid-media", -1);
    expect(d.tabs.map((t) => t.id)).toEqual(["paid-media", "overview"]);
    d = renameTab(d, "overview", "Summary");
    expect(d.tabs[1]?.name).toBe("Summary");
    d = removeTab(removeTab(d, "paid-media"), "overview");
    expect(d.tabs.map((t) => t.id)).toEqual(["overview"]);
  });

  it("knows when the report holds all the tabs it can", () => {
    let d = newDefinition();
    while (canAddTab(d)) d = addTab(d, "Tab").definition;
    expect(d.tabs).toHaveLength(MAX_TABS);
  });

  it("puts, moves and removes modules on one tab", () => {
    let d = newDefinition();
    d = putModule(d, "overview", kpis("a"));
    d = putModule(d, "overview", kpis("b"));
    d = moveModule(d, "overview", "b", -1);
    expect(d.tabs[0]?.modules.map((m) => m.id)).toEqual(["b", "a"]);
    d = putModule(d, "overview", { ...kpis("a"), title: "Results" });
    expect(d.tabs[0]?.modules).toHaveLength(2);
    expect(d.tabs[0]?.modules[1]?.title).toBe("Results");
    d = removeModule(d, "overview", "b");
    expect(d.tabs[0]?.modules.map((m) => m.id)).toEqual(["a"]);
  });

  it("leaves the definition passed in unchanged", () => {
    const d = putModule(newDefinition(), "overview", kpis("a"));
    const before = JSON.stringify(d);
    moveModule(putModule(d, "overview", kpis("b")), "overview", "b", -1);
    removeTab(addTab(d, "Two").definition, "overview");
    expect(JSON.stringify(d)).toBe(before);
  });

  it("gives each type a blank module the editor fills in", () => {
    for (const type of ["kpis", "chart", "table", "targets", "text"] as const) {
      expect(blankModule(type, "m").type).toBe(type);
    }
    const d = putModule(newDefinition(), "overview", blankModule("targets", "t"));
    expect(checkDefinition(d).ok).toBe(true);
  });

  it("adds a filter control, and removing it drops modules' mentions of it", () => {
    let d = addFilterControl(newDefinition(), "platform");
    expect(d.controls.at(-1)).toMatchObject({ id: "platform", type: "filter", default: [] });
    d = addFilterControl(d, "region", "Region");
    expect(d.controls.at(-1)).toMatchObject({ id: "region", label: "Region" });
    d = putModule(d, "overview", { ...kpis("a"), ignore_controls: ["platform"] });
    d = putModule(d, "overview", { ...kpis("b"), ignore_controls: ["platform", "region"] });
    expect(checkDefinition(d).ok).toBe(true);
    d = removeControl(d, "platform");
    expect(d.controls.map((c) => c.id)).toEqual(["dates", "compare", "region"]);
    expect(d.tabs[0]?.modules[0]).not.toHaveProperty("ignore_controls");
    expect(d.tabs[0]?.modules[1]).toMatchObject({ ignore_controls: ["region"] });
    expect(checkDefinition(d).ok).toBe(true);
  });

  it("keeps the date range and comparison", () => {
    const d = newDefinition();
    expect(removeControl(d, "dates")).toBe(d);
    expect(removeControl(d, "compare")).toBe(d);
  });

  it("changes a control in place", () => {
    const d = putControl(newDefinition(), {
      id: "dates",
      type: "date_range",
      interactive: false,
      default: "last_month",
    });
    expect(d.controls[0]).toMatchObject({ interactive: false, default: "last_month" });
    expect(d.controls).toHaveLength(2);
  });

  it("lists every id in use", () => {
    const d = putModule(newDefinition(), "overview", kpis("a"));
    expect([...idsIn(d)].sort()).toEqual(["a", "compare", "dates", "overview"]);
  });
});
