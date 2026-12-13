import {
  checkDefinition,
  MAX_MODULES_PER_TAB,
  MAX_TABS,
  MAX_TITLE,
  STARTERS,
  type KpisModule,
  type Module,
} from "@backcast/reporting";
import { metricDefinition } from "@backcast/semantic";
import { describe, expect, it } from "vitest";
import {
  addFilterControl,
  addStarterTab,
  addTab,
  canAddTab,
  columnName,
  containerOf,
  dropModule,
  duplicateModule,
  duplicateTab,
  idsIn,
  insertModule,
  mintId,
  moveModule,
  moveTab,
  modulesIn,
  noRoomToCopy,
  newDefinition,
  placeModule,
  putControl,
  putModule,
  removeControl,
  removeModule,
  removeTab,
  renameTab,
  resizeModule,
  suggestedModule,
} from "../lib/report-edit.ts";
import { clampHeight, stepWidth, widthNear } from "../components/reports/module-layout.ts";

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

  it("duplicates a tab right after it, its modules under fresh ids, up to the most tabs", () => {
    let d = newDefinition();
    d = putModule(d, "overview", kpis("a"));
    d = putModule(d, "overview", { ...kpis("b"), title: "Results" });
    d = addTab(d, "Paid").definition;
    const copied = duplicateTab(d, "overview");
    if (!copied) throw new Error("not duplicated");
    expect(copied.definition.tabs.map((t) => t.name)).toEqual([
      "Overview",
      "Overview copy",
      "Paid",
    ]);
    const copy = copied.definition.tabs[1];
    expect(copy?.id).toBe(copied.id);
    expect(copy?.modules.map((m) => m.title)).toEqual([undefined, "Results"]);
    // Every id in the report is still its own, and the copy is a valid report.
    const ids = [...idsIn(copied.definition)];
    expect(new Set(ids).size).toBe(
      copied.definition.tabs.reduce((n, t) => n + 1 + t.modules.length, 0) +
        copied.definition.controls.length,
    );
    expect(checkDefinition(copied.definition).ok).toBe(true);
    // The original is unchanged.
    expect(d.tabs).toHaveLength(2);
    // A long name stays within a tab name's length.
    const long = renameTab(d, "paid", "x".repeat(MAX_TITLE));
    expect(duplicateTab(long, "paid")?.definition.tabs[2]?.name).toHaveLength(MAX_TITLE);
    // Nothing to copy, or no room for another tab.
    expect(duplicateTab(d, "nope")).toBeNull();
    while (canAddTab(d)) d = addTab(d, "Tab").definition;
    expect(duplicateTab(d, "overview")).toBeNull();
  });

  it("stacks modules in a column: moved among their own, dragged in and out, freed when it goes", () => {
    let d = newDefinition();
    const column = { id: "col", type: "column", width: "half" } as const;
    d = putModule(d, "overview", kpis("a"));
    d = putModule(d, "overview", column);
    d = putModule(d, "overview", { ...kpis("b"), column: "col" });
    d = putModule(d, "overview", kpis("c"));
    d = putModule(d, "overview", { ...kpis("d"), column: "col" });
    const ids = (def: typeof d, where: string | null) =>
      modulesIn(def.tabs[0]?.modules ?? [], where).map((m) => m.id);
    expect(ids(d, null)).toEqual(["a", "col", "c"]);
    expect(ids(d, "col")).toEqual(["b", "d"]);
    expect(columnName(column, d.tabs[0]?.modules ?? [])).toBe("Column 1");
    // Moving stays among its own: d goes before b, past c on the page.
    const moved = moveModule(d, "overview", "d", -1);
    expect(ids(moved, "col")).toEqual(["d", "b"]);
    expect(ids(moved, null)).toEqual(["a", "col", "c"]);
    // c moves earlier past the column, not into it.
    expect(ids(moveModule(d, "overview", "c", -1), null)).toEqual(["a", "c", "col"]);
    // Dragged into the column, and back out.
    const into = placeModule(d, "overview", "a", 5, "col");
    expect(ids(into, "col")).toEqual(["b", "d", "a"]);
    const out = placeModule(into, "overview", "b", 0, null);
    expect(ids(out, null)).toEqual(["b", "col", "c"]);
    expect(containerOf(out.tabs[0]?.modules[0] as Module, out.tabs[0]?.modules ?? [])).toBeNull();
    // A column never goes in a column.
    expect(ids(placeModule(d, "overview", "col", 0, "col"), null)).toEqual(["col", "a", "c"]);
    // Removing the column puts what it held back on the page, in place.
    const gone = removeModule(d, "overview", "col");
    expect(ids(gone, null)).toEqual(["a", "b", "d", "c"]);
    expect(gone.tabs[0]?.modules.some((m) => "column" in m)).toBe(false);
    expect(checkDefinition(gone).ok).toBe(true);
    // A column's copy holds copies of what it holds, just after it.
    const copied = duplicateModule(d, "overview", "col");
    const cms = copied?.definition.tabs[0]?.modules ?? [];
    expect(cms.map((m) => m.column ?? "")).toEqual([
      "",
      "",
      "",
      copied?.id,
      copied?.id,
      "col",
      "",
      "col",
    ]);
    expect(modulesIn(cms, copied?.id ?? null)).toHaveLength(2);
    expect(copied && checkDefinition(copied.definition).ok).toBe(true);
    // A copy of the tab keeps its modules in its own copy of the column.
    const twin = duplicateTab(d, "overview");
    const twinModules = twin?.definition.tabs[1]?.modules ?? [];
    const twinColumn = twinModules.find((m) => m.type === "column")?.id;
    expect(twinColumn).not.toBe("col");
    expect(twinModules.filter((m) => m.column === twinColumn)).toHaveLength(2);
    expect(twin && checkDefinition(twin.definition).ok).toBe(true);
    // A tab added again from a starter keeps its modules in its own copy of the column.
    const again = addStarterTab(d, {
      id: "overview",
      name: "Again",
      modules: d.tabs[0]?.modules ?? [],
    });
    const copy = again.definition.tabs[1]?.modules ?? [];
    const newColumn = copy.find((m) => m.type === "column")?.id;
    expect(newColumn).not.toBe("col");
    expect(copy.filter((m) => m.column === newColumn).map((m) => m.id)).toHaveLength(2);
    expect(checkDefinition(again.definition).ok).toBe(true);
  });

  it("refuses a copy past a full tab, a column's counting what it holds, and says why", () => {
    let d = newDefinition();
    d = putModule(d, "overview", { id: "col", type: "column" });
    d = putModule(d, "overview", { ...kpis("in"), column: "col" });
    const room = MAX_MODULES_PER_TAB - (d.tabs[0]?.modules.length ?? 0);
    // One short of full: a module still fits, a column and what it holds doesn't.
    for (let i = 0; i < room - 1; i++) d = putModule(d, "overview", kpis(`k${i}`));
    expect(noRoomToCopy(d, "overview", "in")).toBeNull();
    expect(duplicateModule(d, "overview", "in")).not.toBeNull();
    expect(noRoomToCopy(d, "overview", "col")).toBe(
      `A tab holds ${MAX_MODULES_PER_TAB} modules, so there's no room for a copy of this column and the module in it.`,
    );
    expect(duplicateModule(d, "overview", "col")).toBeNull();
    d = putModule(d, "overview", kpis("last"));
    expect(noRoomToCopy(d, "overview", "in")).toMatch(/no room for a copy\. Remove one/);
    expect(duplicateModule(d, "overview", "in")).toBeNull();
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

  it("places a dragged module before the one it's dropped on, or last", () => {
    let d = newDefinition();
    for (const id of ["a", "b", "c", "d"]) d = putModule(d, "overview", kpis(id));
    const ids = (x: typeof d) => x.tabs[0]?.modules.map((m) => m.id);
    expect(ids(placeModule(d, "overview", "d", 0))).toEqual(["d", "a", "b", "c"]);
    expect(ids(placeModule(d, "overview", "a", 2))).toEqual(["b", "a", "c", "d"]);
    expect(ids(placeModule(d, "overview", "a", 4))).toEqual(["b", "c", "d", "a"]);
    expect(ids(placeModule(d, "overview", "b", 1))).toEqual(["a", "b", "c", "d"]);
    expect(ids(placeModule(d, "overview", "b", 2))).toEqual(["a", "b", "c", "d"]);
    expect(ids(placeModule(d, "overview", "c", 99))).toEqual(["a", "b", "d", "c"]);
    expect(ids(placeModule(d, "overview", "zz", 0))).toEqual(["a", "b", "c", "d"]);
  });

  it("leaves the definition passed in unchanged", () => {
    const d = putModule(newDefinition(), "overview", kpis("a"));
    const before = JSON.stringify(d);
    moveModule(putModule(d, "overview", kpis("b")), "overview", "b", -1);
    removeTab(addTab(d, "Two").definition, "overview");
    expect(JSON.stringify(d)).toBe(before);
  });

  it("starts each new module with settings that draw at once, from the brand's headline", () => {
    for (const brandType of ["online_store", "lead_generation", "both"] as const) {
      for (const type of ["kpis", "chart", "table", "targets", "text"] as const) {
        const m = suggestedModule(type, "m", brandType);
        expect(m.type).toBe(type);
        // Valid as it is: it goes on the report the moment it's added.
        expect(checkDefinition(putModule(newDefinition(), "overview", m)).ok).toBe(true);
        if ("metrics" in m) {
          for (const k of m.metrics) expect(metricDefinition(k)).toBeDefined();
        }
      }
    }
    expect(suggestedModule("kpis", "m", "lead_generation")).toMatchObject({
      metrics: ["spend", "leads", "cost_per_lead", "clicks"],
    });
    expect(suggestedModule("chart", "m", "online_store")).toMatchObject({ metrics: ["revenue"] });
  });

  it("inserts a module after another, or last", () => {
    let d = putModule(newDefinition(), "overview", kpis("a"));
    d = putModule(d, "overview", kpis("b"));
    d = insertModule(d, "overview", kpis("c"), "a");
    expect(d.tabs[0]?.modules.map((m) => m.id)).toEqual(["a", "c", "b"]);
    d = insertModule(d, "overview", kpis("d"), null);
    d = insertModule(d, "overview", kpis("e"), "gone");
    expect(d.tabs[0]?.modules.map((m) => m.id)).toEqual(["a", "c", "b", "d", "e"]);
  });

  it("puts a module dragged from the library where it was let go", () => {
    let d = putModule(newDefinition(), "overview", kpis("a"));
    d = putModule(d, "overview", { id: "col", type: "column", width: "half" });
    d = putModule(d, "overview", { ...kpis("b"), column: "col" });
    d = putModule(d, "overview", kpis("c"));
    const ids = (def: typeof d, where: string | null) =>
      modulesIn(def.tabs[0]?.modules ?? [], where).map((m) => m.id);
    // Between modules on the page.
    expect(ids(dropModule(d, "overview", kpis("n"), 1, null), null)).toEqual([
      "a",
      "n",
      "col",
      "c",
    ]);
    // At the end, and first.
    expect(ids(dropModule(d, "overview", kpis("n"), 4, null), null)).toEqual([
      "a",
      "col",
      "c",
      "n",
    ]);
    expect(ids(dropModule(d, "overview", kpis("n"), 0, null), null)).toEqual([
      "n",
      "a",
      "col",
      "c",
    ]);
    // Into a column, before or after what it holds.
    const first = dropModule(d, "overview", kpis("n"), 2, "col");
    expect(ids(first, "col")).toEqual(["n", "b"]);
    expect(ids(first, null)).toEqual(["a", "col", "c"]);
    expect(ids(dropModule(d, "overview", kpis("n"), 3, "col"), "col")).toEqual(["b", "n"]);
    expect(checkDefinition(first).ok).toBe(true);
    // A column never goes in a column.
    const column = dropModule(d, "overview", { id: "col2", type: "column" }, 3, "col");
    expect(ids(column, "col")).toEqual(["b"]);
    expect(ids(column, null)).toEqual(["a", "col", "col2", "c"]);
  });

  it("duplicates a module just after it, with an id of its own", () => {
    let d = putModule(newDefinition(), "overview", { ...kpis("kpis"), title: "Headline" });
    d = putModule(d, "overview", kpis("other"));
    const copy = duplicateModule(d, "overview", "kpis");
    expect(copy?.id).toBe("kpis-2");
    expect(copy?.definition.tabs[0]?.modules.map((m) => m.id)).toEqual(["kpis", "kpis-2", "other"]);
    expect(copy?.definition.tabs[0]?.modules[1]).toMatchObject({ title: "Headline" });
    expect(duplicateModule(d, "overview", "missing")).toBeNull();
  });

  it("resizes a module, leaving the defaults out", () => {
    let d = putModule(newDefinition(), "overview", kpis("a"));
    d = resizeModule(d, "overview", "a", { width: "third", height: 2 });
    expect(d.tabs[0]?.modules[0]).toMatchObject({ width: "third", height: 2 });
    d = resizeModule(d, "overview", "a", { width: "full", height: 1 });
    expect(d.tabs[0]?.modules[0]).toEqual(kpis("a"));
    expect(checkDefinition(d).ok).toBe(true);
  });

  it("snaps a dragged edge to the nearest width, and steps widths and heights", () => {
    expect([1, 2, 3, 4.4, 5, 7, 9.9, 10, 13].map(widthNear)).toEqual([
      "sixth",
      "sixth",
      "quarter",
      "third",
      "half",
      "two_thirds",
      "two_thirds",
      "full",
      "full",
    ]);
    expect(stepWidth("half", 1)).toBe("two_thirds");
    expect(stepWidth("half", -1)).toBe("third");
    expect(stepWidth("full", 1)).toBe("full");
    expect(stepWidth("sixth", -1)).toBe("sixth");
    expect([0, 1.4, 2.6, 9].map(clampHeight)).toEqual([1, 1, 3, 4]);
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

  it("adds a starter's tab, minting ids the report already uses", () => {
    const paid = STARTERS.find((s) => s.key === "paid-media");
    if (!paid) throw new Error("no paid media starter");
    const tab = paid.tab({ brandType: "online_store", dimensions: [] });
    let d = newDefinition();
    const first = addStarterTab(d, tab);
    expect(first.id).toBe("paid-media");
    const second = addStarterTab(first.definition, tab);
    expect(second.id).toBe("paid-media-2");
    d = second.definition;
    expect(d.tabs.map((t) => t.name)).toEqual(["Overview", "Paid media", "Paid media"]);
    expect(checkDefinition(d).ok).toBe(true);
    expect(tab.id).toBe("paid-media");
  });

  it("starters read only catalog metrics", () => {
    for (const brandType of ["online_store", "lead_generation", "both"] as const) {
      for (const s of STARTERS) {
        for (const m of s.tab({ brandType, dimensions: ["channel"] }).modules) {
          for (const key of "metrics" in m ? m.metrics : []) {
            expect(metricDefinition(key), `${s.key}: ${key}`).toBeDefined();
          }
        }
      }
    }
  });
});
