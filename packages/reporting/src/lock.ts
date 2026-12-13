// A report locked to its template (ADR 0019, "Amendment: host templates"): what a write may
// change, and how a new version of the template keeps the report's own starting values. Pure.
import type { Control } from "./controls.ts";
import { checkDefinition, type ReportDefinition } from "./definition.ts";

/** What a locked report's refusal says. */
export const LOCKED_MESSAGE =
  "This report keeps to a locked template: only its name and its controls' starting values can change.";

/** JSON with object keys sorted, so two definitions compare by content, not by key order. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The definition with every control's starting value taken out. */
function withoutDefaults(d: ReportDefinition): unknown {
  return { ...d, controls: d.controls.map(({ default: _default, ...rest }) => rest) };
}

/**
 * Whether `next` keeps to `locked`: the same definition, but for its controls' `default` values.
 * (The report's name isn't part of its definition, so it can always change.)
 */
export function keepsToLock(locked: ReportDefinition, next: ReportDefinition): boolean {
  return canonical(withoutDefaults(locked)) === canonical(withoutDefaults(next));
}

/** Whether two controls are the same one: id, type and, for a filter, dimension. */
export const sameControl = (a: Control, b: Control): boolean =>
  a.id === b.id &&
  a.type === b.type &&
  (a.type !== "filter" || (b.type === "filter" && a.dimension === b.dimension));

/**
 * The template's definition, with the starting value of each control `from` has too (same id,
 * type and, for a filter, dimension) taken from `from`. If that doesn't pass the checks, the
 * template's own starting values are kept throughout.
 */
export function keepDefaults(template: ReportDefinition, from: ReportDefinition): ReportDefinition {
  const merged = {
    ...template,
    controls: template.controls.map((c) => {
      const own = from.controls.find((o) => sameControl(c, o));
      return own ? { ...c, default: own.default } : c;
    }),
  };
  const checked = checkDefinition(merged);
  return checked.ok ? checked.definition : template;
}
