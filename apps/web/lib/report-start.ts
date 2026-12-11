// What a new report starts with (ADR 0019): blank, one starter, or every starter that suits the
// brand, one tab each. Pure, so the list page, the action and the tests share it.
import {
  CORE_STARTERS,
  defaultStarters,
  starterDefinition,
  starterMetrics,
  type ReportDefinition,
  type StarterContext,
  type StarterTab,
} from "@backcast/reporting";
import { metricDefinition } from "@backcast/semantic";
import { providerName } from "./connections.ts";
import { monthSpan } from "./report.ts";
import { newDefinition } from "./report-edit.ts";
import type { TemplateChoice } from "./report-templates.ts";

export const START_BLANK = "blank";
export const START_ALL = "all";

export interface StartChoice {
  /** `blank`, `all`, or a starter's key. */
  key: string;
  name: string;
  description: string;
  /** For a starter: the metrics it shows, by label, in order. */
  metrics?: string | undefined;
  /** For a starter no connection of the brand can fill: which kinds would. */
  missing?: string | undefined;
  /** For a template beyond the built-in starters: the section it's listed under. */
  source?: string | undefined;
}

/** What a starter needs that the brand's connections in reports don't give, in words. */
function missingFor(needs: readonly string[], has: ReadonlySet<string>): string | undefined {
  if (needs.length === 0) {
    return has.size === 0 ? "Needs a connection, which this brand doesn't have yet." : undefined;
  }
  if (needs.some((p) => has.has(p))) return undefined;
  return `Needs ${needs.map(providerName).join(" or ")}, which this brand doesn't have yet.`;
}

/**
 * The picker's choices for a brand, most useful first: all that suit it, then each starter, then
 * the templates beyond the starters (the workspace's own), each under its source.
 */
export function startChoices(
  ctx: StarterContext,
  providers: ReadonlySet<string>,
  templates: readonly TemplateChoice[] = [],
): StartChoice[] {
  const suited = defaultStarters(ctx);
  return [
    { key: START_BLANK, name: "Blank", description: "One empty tab, to build from scratch." },
    {
      key: START_ALL,
      name: "All starters",
      description: `A tab each: ${suited.map((s) => s.name).join(", ")}.`,
    },
    ...CORE_STARTERS.list(ctx).map((s) => ({
      key: s.key,
      name: s.name,
      description: s.description,
      metrics: starterMetrics(s, ctx)
        .map((key) => metricDefinition(key)?.label ?? key)
        .join(", "),
      missing: missingFor(s.providers, providers),
    })),
    ...templates.map((t) => ({
      key: t.key,
      name: t.name,
      description: t.description,
      source: t.source,
    })),
  ];
}

/** The definition and template key a choice makes, or null for a choice that isn't one. */
export function startDefinition(
  key: string,
  ctx: StarterContext,
): { definition: ReportDefinition; templateKey: string | null } | null {
  if (key === START_BLANK) return { definition: newDefinition(), templateKey: null };
  if (key === START_ALL) {
    return {
      definition: starterDefinition(defaultStarters(ctx), ctx),
      templateKey: "all-starters",
    };
  }
  const starter = CORE_STARTERS.list(ctx).find((s) => s.key === key);
  return starter
    ? { definition: starterDefinition([starter], ctx), templateKey: starter.key }
    : null;
}

/**
 * The monthly report saved as a report: the Monthly report starter, its dates set to that month and
 * still changeable, so the saved report opens on the month it was saved from.
 */
export function monthlyDefinition(ctx: StarterContext, month: string): ReportDefinition | null {
  const made = startDefinition("monthly", ctx);
  if (!made) return null;
  const span = monthSpan(month);
  return {
    ...made.definition,
    controls: made.definition.controls.map((c) =>
      c.type === "date_range" ? { ...c, default: span } : c,
    ),
  };
}

/** Each starter's tab for this brand, for the builder's Add tab. */
export function starterTabs(ctx: StarterContext): { key: string; name: string; tab: StarterTab }[] {
  return CORE_STARTERS.list(ctx).map((s) => ({ key: s.key, name: s.name, tab: s.tab(ctx) }));
}
