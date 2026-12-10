// What a new report starts with (ADR 0019): blank, one starter, or every starter that suits the
// brand, one tab each. Pure, so the list page, the action and the tests share it.
import {
  CORE_STARTERS,
  defaultStarters,
  starterDefinition,
  type ReportDefinition,
  type StarterContext,
  type StarterTab,
} from "@backcast/reporting";
import { providerName } from "./connections.ts";
import { newDefinition } from "./report-edit.ts";

export const START_BLANK = "blank";
export const START_ALL = "all";

export interface StartChoice {
  /** `blank`, `all`, or a starter's key. */
  key: string;
  name: string;
  description: string;
  /** For a starter no connection of the brand can fill: which kinds would. */
  missing?: string | undefined;
}

/** The picker's choices for a brand, most useful first: all that suit it, then each starter. */
export function startChoices(ctx: StarterContext, providers: ReadonlySet<string>): StartChoice[] {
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
      missing:
        s.providers.length > 0 && !s.providers.some((p) => providers.has(p))
          ? `Needs ${s.providers.map(providerName).join(" or ")}, which this brand doesn't have yet.`
          : undefined,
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

/** Each starter's tab for this brand, for the builder's Add tab. */
export function starterTabs(ctx: StarterContext): { key: string; name: string; tab: StarterTab }[] {
  return CORE_STARTERS.list(ctx).map((s) => ({ key: s.key, name: s.name, tab: s.tab(ctx) }));
}
