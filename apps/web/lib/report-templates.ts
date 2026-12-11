// A workspace's saved templates, and a host's, in the report pickers (ADR 0019, "Saved templates"
// and "Amendment: host templates"): choices for New report and Add tab, the definition each makes,
// and what Save as a template stores. Pure, so the pages, the actions and the tests share it.
import {
  checkDefinition,
  type Control,
  type Module,
  type ReportDefinition,
} from "@backcast/reporting";
import { MAX_QUERY_FILTERS } from "@backcast/core/query";
import { addStarterTab } from "./report-edit.ts";

/** A choice key for a saved template: `saved:<id>`. */
export const SAVED_PREFIX = "saved:";
/** A choice key for a host's template: `host:<id>`. */
export const HOST_PREFIX = "host:";

/** A saved template as the pickers read it. */
export interface SavedTemplate {
  id: string;
  kind: "report" | "tab";
  name: string;
  purpose: string;
  definition: unknown;
}

/** A template in a picker: where it comes from, and what it makes. */
export interface TemplateChoice {
  key: string;
  name: string;
  description: string;
  kind: "report" | "tab";
  /** The section it's listed under. */
  source: string;
  definition: ReportDefinition;
  /** For a host's template: its id and version, and whether reports made from it keep to it. */
  host?: { id: string; version: number; locked: boolean };
}

export const YOUR_TEMPLATES = "Your templates";

/**
 * Every template beyond the built-in starters, in the order the pickers list them. This is the one
 * place more sources join the list (ADR 0019, "The seam"): the workspace's own saved templates,
 * then a host's (already checked, see hostTemplateChoices). A saved template whose definition this
 * release can't read is left out.
 */
export function templateChoices(
  saved: readonly SavedTemplate[],
  host: readonly TemplateChoice[] = [],
): TemplateChoice[] {
  return [...savedChoices(saved), ...host];
}

function savedChoices(saved: readonly SavedTemplate[]): TemplateChoice[] {
  return saved.flatMap((t) => {
    const checked = checkDefinition(t.definition);
    if (!checked.ok) return [];
    return [
      {
        key: `${SAVED_PREFIX}${t.id}`,
        name: t.name,
        description:
          t.purpose ||
          (t.kind === "tab"
            ? "A page saved in this workspace."
            : `A report saved in this workspace: ${checked.definition.tabs.map((x) => x.name).join(", ")}.`),
        kind: t.kind,
        source: YOUR_TEMPLATES,
        definition: checked.definition,
      },
    ];
  });
}

const HOST_ID = /^[a-z0-9_-]{1,64}$/;
// The same limits @backcast/db puts on saved templates; this file runs in the browser too, so it
// doesn't import the database package for them.
const MAX_NAME = 120;
const MAX_PURPOSE = 500;
/** The most templates the pickers take from a host; the rest are left out and logged. */
export const MAX_HOST_TEMPLATES = 200;
/** The highest template version a report can record (a Postgres integer). */
export const MAX_VERSION = 2_147_483_647;

/** A host template the core left out, and why: for the log, never shown. */
export interface DroppedTemplate {
  id: string;
  problems: string[];
}

const text = (v: unknown, max: number): string | null =>
  typeof v === "string" && v.trim().length > 0 && v.trim().length <= max ? v.trim() : null;

/**
 * A host's templates as choices, each checked as a saved one is: its id, version, text, kind and
 * definition (a page has exactly one tab). A template that fails is dropped with its problems, and
 * so is a second with the same id, and a locked page: only a report may be locked.
 */
export function hostTemplateChoices(list: readonly unknown[]): {
  choices: TemplateChoice[];
  dropped: DroppedTemplate[];
} {
  const choices: TemplateChoice[] = [];
  const dropped: DroppedTemplate[] = [];
  const seen = new Set<string>();
  for (const [index, item] of list.entries()) {
    if (index >= MAX_HOST_TEMPLATES) {
      dropped.push({
        id: `(${list.length - MAX_HOST_TEMPLATES} more)`,
        problems: [`a host offers at most ${MAX_HOST_TEMPLATES} templates`],
      });
      break;
    }
    const t = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    const id = typeof t.id === "string" ? t.id : "";
    const problems: string[] = [];
    if (!HOST_ID.test(id)) problems.push("the id is 1 to 64 of a-z, 0-9, - and _");
    else if (seen.has(id)) problems.push("another template has this id");
    if (!(
      typeof t.version === "number" &&
      Number.isSafeInteger(t.version) &&
      t.version > 0 &&
      t.version <= MAX_VERSION
    )) {
      problems.push(`the version is a whole number from 1 to ${MAX_VERSION}`);
    }
    const library = text(t.library, MAX_NAME);
    if (!library) problems.push(`the library is 1 to ${MAX_NAME} characters`);
    else if (library.toLowerCase() === YOUR_TEMPLATES.toLowerCase()) {
      problems.push(`the library can't be "${YOUR_TEMPLATES}", the workspace's own section`);
    }
    const name = text(t.name, MAX_NAME);
    if (!name) problems.push(`the name is 1 to ${MAX_NAME} characters`);
    // No purpose, an empty one and a blank one are all "none", as for a saved template.
    const purpose =
      t.purpose === undefined || t.purpose === null
        ? ""
        : typeof t.purpose === "string" && t.purpose.trim().length <= MAX_PURPOSE
          ? t.purpose.trim()
          : null;
    if (purpose === null)
      problems.push(`what it's for is text of at most ${MAX_PURPOSE} characters`);
    const kind = t.kind === "report" || t.kind === "tab" ? t.kind : null;
    if (!kind) problems.push('the kind is "report" or "tab"');
    if (typeof t.locked !== "boolean") problems.push("locked is true or false");
    else if (t.locked && kind === "tab") problems.push("only a report can be locked");
    const checked = checkDefinition(t.definition);
    if (!checked.ok) problems.push(...checked.problems);
    else if (kind === "tab" && checked.definition.tabs.length !== 1) {
      problems.push("a page has exactly one tab");
    }
    if (HOST_ID.test(id)) seen.add(id);
    if (problems.length > 0 || !checked.ok || !kind || !name || !library) {
      dropped.push({ id: id.slice(0, 64) || "(no id)", problems });
      continue;
    }
    choices.push({
      key: `${HOST_PREFIX}${id}`,
      name,
      description:
        (purpose ||
          (kind === "tab"
            ? `A page from ${library}.`
            : `A report from ${library}: ${checked.definition.tabs.map((x) => x.name).join(", ")}.`)) +
        (t.locked ? ` Locked: reports made from it keep to it.` : ""),
      kind,
      source: library,
      definition: checked.definition,
      host: { id, version: t.version as number, locked: t.locked === true },
    });
  }
  return { choices, dropped };
}

/** The id a `host:<id>` key names, or null for any other key. */
export function hostTemplateId(key: string): string | null {
  return key.startsWith(HOST_PREFIX) ? key.slice(HOST_PREFIX.length) : null;
}

/** The id a `saved:<id>` key names, or null for any other key. */
export function savedTemplateId(key: string): string | null {
  return key.startsWith(SAVED_PREFIX) ? key.slice(SAVED_PREFIX.length) : null;
}

/**
 * What Save as a template stores: the whole report, or one page of it with the report's controls
 * (the page's modules may name them).
 */
export function templateDefinition(
  d: ReportDefinition,
  kind: "report" | "tab",
  tabId: string,
): ReportDefinition | null {
  if (kind === "report") return d;
  const tab = d.tabs.find((t) => t.id === tabId);
  return tab ? { ...d, tabs: [tab] } : null;
}

/** The receiving report's control that stands for a template's: same kind, same dimension. */
function matching(control: Control, controls: readonly Control[]): Control | undefined {
  if (control.type === "filter") {
    return controls.find((c) => c.type === "filter" && c.dimension === control.dimension);
  }
  return controls.find((c) => c.type === control.type);
}

/**
 * A saved page added to a report as a new tab. What its modules say about the template's controls
 * is moved onto the report's matching ones (the date range, the comparison, a filter by the same
 * dimension); a control the report doesn't have is dropped, with the module's own range or
 * comparison that went with it. A module that would filter more dimensions than one query allows
 * ignores the report's extra filters. Ids are minted afresh where the report already
 * uses them.
 */
export function addTemplateTab(
  d: ReportDefinition,
  template: ReportDefinition,
): { definition: ReportDefinition; id: string } | null {
  const tab = template.tabs[0];
  if (!tab) return null;
  const ids = new Map<string, Control | undefined>(
    template.controls.map((c) => [c.id, matching(c, d.controls)] as const),
  );
  const rangeId = d.controls.find((c) => c.type === "date_range")?.id;
  const compareId = d.controls.find((c) => c.type === "compare")?.id;
  const filters = d.controls.filter((c) => c.type === "filter");
  const modules = tab.modules.map((m): Module => {
    if (m.type !== "kpis" && m.type !== "chart" && m.type !== "table") return m;
    const ignored = (m.ignore_controls ?? []).flatMap((id) => {
      const c = ids.get(id);
      return c ? [c.id] : [];
    });
    // The module's own filters and the report's it doesn't ignore must fit in one query: past
    // the limit, it ignores the report's other filters, last first.
    const own = new Set((m.filters ?? []).map((f) => f.dimension));
    const applied = () =>
      new Set([...own, ...filters.filter((c) => !ignored.includes(c.id)).map((c) => c.dimension)])
        .size;
    for (const c of [...filters].reverse()) {
      if (applied() <= MAX_QUERY_FILTERS) break;
      if (!ignored.includes(c.id) && !own.has(c.dimension)) ignored.push(c.id);
    }
    const { ignore_controls: _ignored, range, compare, ...rest } = m;
    return {
      ...rest,
      ...(ignored.length > 0 ? { ignore_controls: ignored } : {}),
      ...(range !== undefined && rangeId !== undefined && ignored.includes(rangeId)
        ? { range }
        : {}),
      ...(compare !== undefined && compareId !== undefined && ignored.includes(compareId)
        ? { compare }
        : {}),
    } as Module;
  });
  return addStarterTab(d, { ...tab, modules });
}
