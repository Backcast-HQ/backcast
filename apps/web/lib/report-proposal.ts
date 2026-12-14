// What a template's new version would change in a report, in words, for the builder's "Template
// updated" review (ADR 0019, "Amendment: host templates"). Pure, so it can be tested.
import {
  canonical,
  sameControl,
  type Control,
  type Module,
  type ReportDefinition,
} from "@backcast/reporting";

// By content, not key order: an edit may build an object with its keys in another order.
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/** A control as the template sets it, without the starting value the team may keep. */
const shape = (c: Control) => {
  const { default: _start, ...rest } = c;
  return rest;
};

const CONTROL_WORDS: Record<Control["type"], string> = {
  date_range: "the dates",
  compare: "the comparison",
  filter: "a filter",
};

/**
 * The changes from `current` to `proposed`, one line each, in the order a reader meets them:
 * controls, then each tab and its modules. Starting values are listed apart, as the team may keep
 * theirs. `title` names a module as the builder does.
 */
export function proposalChanges(
  current: ReportDefinition,
  proposed: ReportDefinition,
  title: (m: Module) => string,
): { changes: string[]; startingValues: string[] } {
  const changes: string[] = [];
  const startingValues: string[] = [];

  const before = new Map(current.controls.map((c) => [c.id, c] as const));
  const after = new Map(proposed.controls.map((c) => [c.id, c] as const));
  for (const c of proposed.controls) {
    const was = before.get(c.id);
    const what =
      c.type === "filter" ? `the filter on ${c.label ?? c.dimension}` : CONTROL_WORDS[c.type];
    if (!was) changes.push(`Adds ${what}`);
    else if (!same(shape(was), shape(c))) changes.push(`Changes ${what}`);
    // Use it keeps the report's starting value for any control it still has (keepDefaults), so
    // each one that differs is the person's to choose, whether or not the control changed too.
    if (was && sameControl(was, c) && !same(was.default, c.default)) {
      startingValues.push(`Starts ${what} differently`);
    }
  }
  for (const c of current.controls) {
    if (!after.has(c.id)) {
      changes.push(
        `Removes ${c.type === "filter" ? `the filter on ${c.label ?? c.dimension}` : CONTROL_WORDS[c.type]}`,
      );
    }
  }

  const modulesBefore = new Map(
    current.tabs.flatMap((t) => t.modules.map((m) => [m.id, { m, tabId: t.id }] as const)),
  );
  const modulesAfter = new Set(proposed.tabs.flatMap((t) => t.modules.map((m) => m.id)));
  const tabsBefore = new Map(current.tabs.map((t) => [t.id, t] as const));
  const tabsAfter = new Set(proposed.tabs.map((t) => t.id));
  for (const tab of proposed.tabs) {
    const was = tabsBefore.get(tab.id);
    if (!was) changes.push(`Adds the ${tab.name} tab`);
    else if (was.name !== tab.name) changes.push(`Renames the ${was.name} tab to ${tab.name}`);
    for (const m of tab.modules) {
      const old = modulesBefore.get(m.id);
      if (!old) {
        if (was) changes.push(`Adds ${title(m)} to ${tab.name}`);
      } else {
        if (old.tabId !== tab.id) changes.push(`Moves ${title(m)} to ${tab.name}`);
        if (!same(old.m, m)) changes.push(`Changes ${title(m)} on ${tab.name}`);
      }
    }
    const kept = (ids: string[], other: { has: (id: string) => boolean }) =>
      ids.filter((id) => other.has(id));
    if (
      was &&
      !same(
        kept(
          was.modules.map((m) => m.id),
          new Set(tab.modules.map((m) => m.id)),
        ),
        kept(
          tab.modules.map((m) => m.id),
          new Set(was.modules.map((m) => m.id)),
        ),
      )
    ) {
      changes.push(`Reorders ${tab.name}`);
    }
  }
  for (const tab of current.tabs) {
    if (!tabsAfter.has(tab.id)) {
      changes.push(`Removes the ${tab.name} tab`);
      continue;
    }
    for (const m of tab.modules) {
      if (!modulesAfter.has(m.id)) changes.push(`Removes ${title(m)} from ${tab.name}`);
    }
  }
  if (
    !same(
      current.tabs.map((t) => t.id).filter((id) => tabsAfter.has(id)),
      proposed.tabs.map((t) => t.id).filter((id) => tabsBefore.has(id)),
    )
  ) {
    changes.push("Reorders the tabs");
  }
  return { changes, startingValues };
}
