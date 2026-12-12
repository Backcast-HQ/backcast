// The report builder's edits (ADR 0019), as pure functions over a definition, so the browser's
// builder and the tests share them. Each returns a new definition and leaves the one passed alone.
// Nothing here checks a whole definition: `checkDefinition` does that before a save, here and on
// the server.
import {
  DEFINITION_VERSION,
  MAX_MODULES_PER_TAB,
  MAX_TABS,
  MAX_TITLE,
  type BrandType,
  type Control,
  type Module,
  type ModuleType,
  type ReportDefinition,
  type Width,
  type Height,
} from "@backcast/reporting";

/** A new report: the last 30 days against the period before, both changeable, and one empty tab. */
export function newDefinition(): ReportDefinition {
  return {
    version: DEFINITION_VERSION,
    controls: [
      { id: "dates", type: "date_range", interactive: true, default: "last_30_days" },
      { id: "compare", type: "compare", interactive: true, default: "previous_period" },
    ],
    tabs: [{ id: "overview", name: "Overview", modules: [] }],
  };
}

/** Every id the definition uses, tabs, modules and controls alike. */
export function idsIn(d: ReportDefinition): Set<string> {
  return new Set([
    ...d.controls.map((c) => c.id),
    ...d.tabs.flatMap((t) => [t.id, ...t.modules.map((m) => m.id)]),
  ]);
}

/** An id from a word, lowercase and hyphenated, numbered past any already taken. */
export function mintId(word: string, taken: ReadonlySet<string>): string {
  const stem =
    word
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 30) || "item";
  if (!taken.has(stem)) return stem;
  for (let n = 2; ; n++) {
    const id = `${stem}-${n}`;
    if (!taken.has(id)) return id;
  }
}

export const canAddTab = (d: ReportDefinition) => d.tabs.length < MAX_TABS;
export const canAddModule = (d: ReportDefinition, tabId: string) =>
  (d.tabs.find((t) => t.id === tabId)?.modules.length ?? MAX_MODULES_PER_TAB) < MAX_MODULES_PER_TAB;

/** Adds a tab at the end. */
export function addTab(
  d: ReportDefinition,
  name: string,
): { definition: ReportDefinition; id: string } {
  const id = mintId(name, idsIn(d));
  return { definition: { ...d, tabs: [...d.tabs, { id, name, modules: [] }] }, id };
}

/**
 * Adds a starter's tab at the end. Its ids are kept where they're free and minted afresh where the
 * report already uses them, so the same starter can be added twice.
 */
export function addStarterTab(
  d: ReportDefinition,
  tab: { id: string; name: string; modules: readonly Module[] },
): { definition: ReportDefinition; id: string } {
  const taken = idsIn(d);
  const fresh = (id: string) => {
    const next = mintId(id, taken);
    taken.add(next);
    return next;
  };
  const id = fresh(tab.id);
  const modules = freshModules(tab.modules, fresh);
  return { definition: { ...d, tabs: [...d.tabs, { id, name: tab.name, modules }] }, id };
}

/** A tab's modules under fresh ids, a module in a column naming the column by its new id too. */
function freshModules(modules: readonly Module[], fresh: (id: string) => string): Module[] {
  const renamed = new Map(modules.map((m) => [m.id, fresh(m.id)] as const));
  return modules.map((m) => {
    const moved = { ...m, id: renamed.get(m.id) ?? m.id };
    return m.column !== undefined ? { ...moved, column: renamed.get(m.column) ?? m.column } : moved;
  });
}

/**
 * Copies a tab, with its modules under fresh ids, right after it, named "<name> copy". Null when
 * there's no such tab or the report has as many tabs as it can.
 */
export function duplicateTab(
  d: ReportDefinition,
  tabId: string,
): { definition: ReportDefinition; id: string } | null {
  const index = d.tabs.findIndex((t) => t.id === tabId);
  const found = d.tabs[index];
  if (!found || !canAddTab(d)) return null;
  const taken = idsIn(d);
  const fresh = (id: string) => {
    const next = mintId(id, taken);
    taken.add(next);
    return next;
  };
  const id = fresh(found.id);
  const name = `${found.name.slice(0, MAX_TITLE - " copy".length)} copy`;
  const modules = freshModules(found.modules, fresh);
  const tabs = [...d.tabs];
  tabs.splice(index + 1, 0, { ...found, id, name, modules });
  return { definition: { ...d, tabs }, id };
}

export function renameTab(d: ReportDefinition, tabId: string, name: string): ReportDefinition {
  return { ...d, tabs: d.tabs.map((t) => (t.id === tabId ? { ...t, name } : t)) };
}

/** Removes a tab and its modules. A report keeps at least one tab. */
export function removeTab(d: ReportDefinition, tabId: string): ReportDefinition {
  if (d.tabs.length <= 1) return d;
  return { ...d, tabs: d.tabs.filter((t) => t.id !== tabId) };
}

/** Swaps an item with its neighbor, by -1 (earlier) or 1 (later). Unchanged at either end. */
function move<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to] as T, next[index] as T];
  return next;
}

export function moveTab(d: ReportDefinition, tabId: string, by: -1 | 1): ReportDefinition {
  return {
    ...d,
    tabs: move(
      d.tabs,
      d.tabs.findIndex((t) => t.id === tabId),
      by,
    ),
  };
}

const onTab = (
  d: ReportDefinition,
  tabId: string,
  change: (modules: Module[]) => Module[],
): ReportDefinition => ({
  ...d,
  tabs: d.tabs.map((t) => (t.id === tabId ? { ...t, modules: change(t.modules) } : t)),
});

/** Adds a module at the end of the tab, or puts it in place of the module with its id. */
export function putModule(d: ReportDefinition, tabId: string, module: Module): ReportDefinition {
  return onTab(d, tabId, (modules) =>
    modules.some((m) => m.id === module.id)
      ? modules.map((m) => (m.id === module.id ? module : m))
      : [...modules, module],
  );
}

/** Sets a module's width and height, leaving out the defaults (full width, one row). */
export function resizeModule(
  d: ReportDefinition,
  tabId: string,
  moduleId: string,
  size: { width: Width; height: Height },
): ReportDefinition {
  return onTab(d, tabId, (modules) =>
    modules.map((m) => {
      if (m.id !== moduleId) return m;
      const { width: _w, height: _h, ...rest } = m;
      return {
        ...rest,
        ...(size.width === "full" ? {} : { width: size.width }),
        ...(size.height === 1 ? {} : { height: size.height }),
      } as Module;
    }),
  );
}

/**
 * Where a module sits: the id of the column on its tab it's in, or null for the page itself. A
 * column always sits on the page, and a module naming a column the tab lacks sits on the page.
 */
export function containerOf(m: Module, modules: readonly Module[]): string | null {
  if (m.type === "column" || m.column === undefined) return null;
  const column = m.column;
  return modules.some((c) => c.type === "column" && c.id === column) ? column : null;
}

/** The modules of a tab that sit in a container: the page's own (null), or a column's. */
export function modulesIn(modules: readonly Module[], container: string | null): Module[] {
  return modules.filter((m) => containerOf(m, modules) === container);
}

/** Swaps a module with its neighbor in the same place: the page, or the column it's in. */
export function moveModule(
  d: ReportDefinition,
  tabId: string,
  moduleId: string,
  by: -1 | 1,
): ReportDefinition {
  return onTab(d, tabId, (modules) => {
    const from = modules.findIndex((m) => m.id === moduleId);
    const moving = modules[from];
    if (!moving) return [...modules];
    const where = containerOf(moving, modules);
    let to = from + by;
    while (
      to >= 0 &&
      to < modules.length &&
      containerOf(modules[to] as Module, modules) !== where
    ) {
      to += by;
    }
    if (to < 0 || to >= modules.length) return [...modules];
    const next = [...modules];
    [next[from], next[to]] = [next[to] as Module, moving];
    return next;
  });
}

/** A column's name in the builder: its title, or "Column" and its place among the tab's columns. */
export function columnName(column: Module, modules: readonly Module[]): string {
  if (column.title) return column.title;
  const n = modules.filter((m) => m.type === "column").findIndex((m) => m.id === column.id);
  return `Column ${n + 1}`;
}

/** A module without its column, back on the page. */
function onPage(m: Module): Module {
  if (m.column === undefined) return m;
  const { column: _column, ...rest } = m;
  return rest as Module;
}

/**
 * Moves a module to just before the module now at `before` (the tab's length puts it last), as a
 * drag drops it. Unchanged for a module the tab doesn't have.
 */
export function placeModule(
  d: ReportDefinition,
  tabId: string,
  moduleId: string,
  before: number,
  /** Where it lands, when a drag says: a column's id, or null for the page. A column stays put. */
  into?: string | null,
): ReportDefinition {
  return onTab(d, tabId, (modules) => {
    const from = modules.findIndex((m) => m.id === moduleId);
    const found = modules[from];
    if (!found) return modules;
    const moving =
      into === undefined || found.type === "column"
        ? found
        : into === null
          ? onPage(found)
          : { ...found, column: into };
    const rest = modules.filter((m) => m.id !== moduleId);
    const at = Math.max(0, Math.min(rest.length, before > from ? before - 1 : before));
    return [...rest.slice(0, at), moving, ...rest.slice(at)];
  });
}

export function removeModule(
  d: ReportDefinition,
  tabId: string,
  moduleId: string,
): ReportDefinition {
  // What was in a removed column goes back on the page, in order, where the column was.
  return onTab(d, tabId, (modules) => {
    const at = modules.findIndex((m) => m.id === moduleId);
    const removed = modules[at];
    if (!removed) return [...modules];
    if (removed.type !== "column") return modules.filter((m) => m.id !== moduleId);
    const held = modulesIn(modules, moduleId);
    const rest = modules.filter((m) => m.id !== moduleId && !held.includes(m));
    const before = modules.slice(0, at).filter((m) => !held.includes(m)).length;
    return [...rest.slice(0, before), ...held.map(onPage), ...rest.slice(before)];
  });
}

/** Puts a control in place of the one with its id, or adds it at the end. */
export function putControl(d: ReportDefinition, control: Control): ReportDefinition {
  return {
    ...d,
    controls: d.controls.some((c) => c.id === control.id)
      ? d.controls.map((c) => (c.id === control.id ? control : c))
      : [...d.controls, control],
  };
}

/** Adds a filter control on a dimension, every value kept, changeable by viewers. */
export function addFilterControl(
  d: ReportDefinition,
  dimension: string,
  label?: string,
): ReportDefinition {
  const id = mintId(dimension, idsIn(d));
  return putControl(d, {
    id,
    type: "filter",
    dimension,
    interactive: true,
    default: [],
    ...(label ? { label } : {}),
  });
}

/**
 * Removes a filter control, and every module's mention of it, so no module ignores a control the
 * report no longer has. The date range and the comparison stay: a report has one of each.
 */
export function removeControl(d: ReportDefinition, controlId: string): ReportDefinition {
  const control = d.controls.find((c) => c.id === controlId);
  if (!control || control.type !== "filter") return d;
  return {
    ...d,
    controls: d.controls.filter((c) => c.id !== controlId),
    tabs: d.tabs.map((t) => ({
      ...t,
      modules: t.modules.map((m) => {
        if (!("ignore_controls" in m) || !m.ignore_controls) return m;
        const rest = m.ignore_controls.filter((id) => id !== controlId);
        const { ignore_controls: _gone, ...without } = m;
        return (rest.length > 0 ? { ...without, ignore_controls: rest } : without) as Module;
      }),
    })),
  };
}

/** What a new module starts with, by brand type: the brand's headline, so it draws at once. */
const SUGGESTED: Record<BrandType, readonly [string, string, ...string[]]> = {
  online_store: ["spend", "revenue", "orders", "roas"],
  lead_generation: ["spend", "leads", "cost_per_lead", "clicks"],
  both: ["spend", "revenue", "leads", "roas"],
};

/**
 * A module added in the builder, with suggested settings rather than empty ones, so the canvas
 * draws it on the brand's data straight away and the panel changes it from there.
 */
export function suggestedModule(type: ModuleType, id: string, brandType: BrandType): Module {
  const [spend, result, ...rest] = SUGGESTED[brandType];
  switch (type) {
    case "kpis":
      return { id, type, metrics: [spend, result, ...rest], spark: true, targets: true };
    case "scorecard":
      return { id, type, metrics: [result], spark: true, targets: true };
    case "chart":
      return { id, type, chart: "line", metrics: [result] };
    case "table":
      return { id, type, rows: { breakdown: "platform" }, metrics: [spend, result], totals: true };
    case "targets":
      return { id, type };
    case "text":
      return { id, type, body: "Write here." };
    case "column":
      return { id, type, width: "half" };
  }
}

/**
 * Puts a new module just after the module `after`, or last when that's null or not on the tab, as
 * adding with a module selected does.
 */
export function insertModule(
  d: ReportDefinition,
  tabId: string,
  module: Module,
  after: string | null,
): ReportDefinition {
  return onTab(d, tabId, (modules) => {
    const at = modules.findIndex((m) => m.id === after);
    return at < 0
      ? [...modules, module]
      : [...modules.slice(0, at + 1), module, ...modules.slice(at + 1)];
  });
}

/**
 * Puts a new module where a drag from the library let it go: just before the module now at
 * `before` (the length puts it last), in a column's id or on the page (null). A column always goes
 * on the page.
 */
export function dropModule(
  d: ReportDefinition,
  tabId: string,
  module: Module,
  before: number,
  into: string | null,
): ReportDefinition {
  return placeModule(insertModule(d, tabId, module, null), tabId, module.id, before, into);
}

/**
 * Why a module can't be copied on its tab, for a note by its Duplicate button: the copy, and a
 * column's copies of what it holds, would take the tab past its modules. Null when it fits.
 */
export function noRoomToCopy(d: ReportDefinition, tabId: string, moduleId: string): string | null {
  const modules = d.tabs.find((t) => t.id === tabId)?.modules ?? [];
  const found = modules.find((m) => m.id === moduleId);
  if (!found) return null;
  const held = found.type === "column" ? modulesIn(modules, moduleId).length : 0;
  if (modules.length + 1 + held <= MAX_MODULES_PER_TAB) return null;
  return held > 0
    ? `A tab holds ${MAX_MODULES_PER_TAB} modules, so there's no room for a copy of this column and the ${held === 1 ? "module" : `${held} modules`} in it.`
    : `A tab holds ${MAX_MODULES_PER_TAB} modules, so there's no room for a copy. Remove one to make room.`;
}

/** A copy of a module, with an id of its own, just after it; null when the tab is full. */
export function duplicateModule(
  d: ReportDefinition,
  tabId: string,
  moduleId: string,
): { definition: ReportDefinition; id: string } | null {
  const modules = d.tabs.find((t) => t.id === tabId)?.modules ?? [];
  const found = modules.find((m) => m.id === moduleId);
  if (!found || noRoomToCopy(d, tabId, moduleId) !== null) return null;
  const taken = idsIn(d);
  const id = mintId(found.type, taken);
  if (found.type !== "column") {
    return { definition: insertModule(d, tabId, { ...found, id }, moduleId), id };
  }
  // A column's copy holds copies of what it holds, if the tab has room for them all.
  taken.add(id);
  const held = modulesIn(modules, moduleId);
  const copies = held.map((m) => {
    const copy = { ...m, id: mintId(m.type, taken), column: id };
    taken.add(copy.id);
    return copy;
  });
  const at = modules.findIndex((m) => m.id === moduleId);
  return {
    definition: onTab(d, tabId, (ms) => [
      ...ms.slice(0, at + 1),
      { ...found, id },
      ...copies,
      ...ms.slice(at + 1),
    ]),
    id,
  };
}
