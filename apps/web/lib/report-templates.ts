// A workspace's saved templates in the report pickers (ADR 0019, "Saved templates"): choices for
// New report and Add tab, the definition each makes, and what Save as a template stores. Pure, so
// the pages, the actions and the tests share it.
import {
  checkDefinition,
  type Control,
  type Module,
  type ReportDefinition,
} from "@backcast/reporting";
import { addStarterTab } from "./report-edit.ts";

/** A choice key for a saved template: `saved:<id>`. */
export const SAVED_PREFIX = "saved:";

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
}

export const YOUR_TEMPLATES = "Your templates";

/**
 * Every template beyond the built-in starters, in the order the pickers list them. This is the one
 * place more sources join the list (ADR 0019, "The seam"): the workspace's own saved templates
 * now, and a host's later. A template whose definition this release can't read is left out.
 */
export function templateChoices(saved: readonly SavedTemplate[]): TemplateChoice[] {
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
 * comparison that went with it. Ids are minted afresh where the report already uses them.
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
  const modules = tab.modules.map((m): Module => {
    if (!("ignore_controls" in m) || !m.ignore_controls) return m;
    const ignored = m.ignore_controls.flatMap((id) => {
      const c = ids.get(id);
      return c ? [c.id] : [];
    });
    const {
      ignore_controls: _ignored,
      range: _range,
      compare: _compare,
      ...rest
    } = m as typeof m & {
      range?: unknown;
      compare?: unknown;
    };
    return {
      ...rest,
      ...(ignored.length > 0 ? { ignore_controls: ignored } : {}),
      ...("range" in m && rangeId !== undefined && ignored.includes(rangeId)
        ? { range: m.range }
        : {}),
      ...("compare" in m && compareId !== undefined && ignored.includes(compareId)
        ? { compare: m.compare }
        : {}),
    } as Module;
  });
  return addStarterTab(d, { ...tab, modules });
}
