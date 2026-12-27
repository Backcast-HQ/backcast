// A lookup draft (ADR 0037) as the Fields page opens it: the person's own open draft, either a new
// lookup with its entries or names for a lookup's values with no name yet, who made it, its summary,
// and the numbers the check flagged. Names and values are data, shown as text.
import {
  matchKey,
  type AiDraftFlag,
  type LookupDraft,
  type LookupEntry,
  type LookupFallback,
} from "@backcast/core";
import { asPerson, getLookup, openAiDraft, type ScopedTx } from "@backcast/db";
import { draftBy } from "./metric-drafts.ts";
import type { LookupDraftProps, LookupView } from "./lookups.ts";
import { sourceName, type LookupsData } from "./lookups-data.ts";
import { dimensionLabel } from "./report-view.ts";

export interface LookupDraftView {
  id: string;
  draft: LookupDraft;
  /** The model's words: data, shown as plain text. */
  summary: string;
  by: string;
  flags: AiDraftFlag[];
}

/**
 * The person's open lookup draft on the brand, or `gone` when the id names none they can open:
 * accepted, discarded, expired, someone else's, another brand's, or names for a lookup that's
 * since gone, been archived, or isn't the brand's own.
 */
export async function loadLookupDraft(
  tx: ScopedTx,
  userId: string,
  brandId: string,
  draftId: string,
): Promise<LookupDraftView | "gone"> {
  const draft = await asPerson(tx, userId, (p) =>
    openAiDraft(p, draftId, { userId, brandId, kind: "lookup" }),
  );
  if (!draft) return "gone";
  if (draft.payload.mode === "names") {
    const lookup = await getLookup(tx, draft.payload.lookup_id);
    if (lookup?.brandId !== brandId || lookup.archivedAt !== null) return "gone";
  }
  return {
    id: draft.id,
    draft: draft.payload,
    summary: draft.summary,
    by: draftBy(draft),
    flags: draft.checks.flagged,
  };
}

/**
 * A lookup's entries with a draft's names added after them, for the card to open with. A value
 * someone has named since the draft was made keeps their name: the draft only adds.
 */
export function withDraftedNames(
  current: readonly LookupEntry[],
  drafted: readonly LookupEntry[],
): { entries: LookupEntry[]; added: LookupEntry[]; namedSince: number } {
  const have = new Set(current.map((e) => matchKey(e.key)));
  const added = drafted.filter((e) => !have.has(matchKey(e.key)));
  return { entries: [...current, ...added], added, namedSince: drafted.length - added.length };
}

/** The drafted names the check flagged, by value's match key: `entries.<i>` names the i-th. */
export function flaggedNames(
  drafted: readonly LookupEntry[],
  flags: readonly AiDraftFlag[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of flags) {
    const at = /^entries\.(\d+)$/.exec(f.field);
    const entry = at ? drafted[Number(at[1])] : undefined;
    if (entry) out.set(matchKey(entry.key), entry.value);
  }
  return out;
}

/**
 * A draft as its card takes it, beside the page's lookups: a new one as a card of its own, named
 * by its source and dimension as the page names them, or names added to the brand's own lookup.
 * `gone` when that lookup isn't on the page to add to.
 */
export function lookupDraftProps(
  view: LookupDraftView,
  data: LookupsData,
  madeAt: { at: string; text: string },
): LookupDraftProps | "gone" {
  const { draft } = view;
  const summaryFlags = view.flags
    .filter((f) => f.field === "summary")
    .map((f) => ({ start: f.start, end: f.end, ...(f.reason ? { reason: f.reason } : {}) }));
  const common = {
    id: view.id,
    by: view.by,
    summary: view.summary,
    summaryFlags,
    flagged: view.flags.length,
    flaggedNames: [...flaggedNames(draft.entries, view.flags)],
  };
  if (draft.mode === "names") {
    const lookup = data.lookups.find((l) => l.id === draft.lookup_id && !l.template);
    if (!lookup || lookup.archived) return "gone";
    const named = withDraftedNames(lookup.entries, draft.entries);
    return {
      ...common,
      mode: "names",
      lookup,
      entries: named.entries,
      added: named.added.map((e) => matchKey(e.key)),
      labelFlagged: false,
      namedSince: named.namedSince,
    };
  }
  const { key, label, source, dimension, fallback } = draft.lookup;
  const offered = data.sources.find((s) => s.source === source);
  const lookup: LookupView = {
    id: view.id,
    key,
    label,
    source,
    sourceName: offered?.name ?? sourceName(source),
    dimension,
    dimensionLabel:
      offered?.dimensions.find((d) => d.key === dimension)?.label ?? dimensionLabel(dimension),
    fallback,
    entries: draft.entries,
    archived: false,
    madeBy: null,
    madeAt: madeAt.at,
    madeAtText: madeAt.text,
    changedBy: null,
    changedAt: madeAt.at,
    changedAtText: madeAt.text,
    readers: [],
    changes: [],
    template: false,
    hiddenEntries: 0,
    overridesTemplate: false,
  };
  return {
    ...common,
    mode: "new",
    lookup,
    entries: draft.entries,
    added: draft.entries.map((e) => matchKey(e.key)),
    labelFlagged: view.flags.some((f) => f.field === "label"),
    namedSince: 0,
  };
}

interface LookupState {
  label: string;
  fallback: LookupFallback;
  entries: readonly LookupEntry[];
}

/** Whether two lookups say the same, whatever order their entries are in. */
export function sameLookupState(a: LookupState, b: LookupState): boolean {
  if (a.label !== b.label || JSON.stringify(a.fallback) !== JSON.stringify(b.fallback)) {
    return false;
  }
  if (a.entries.length !== b.entries.length) return false;
  const names = new Map(a.entries.map((e) => [matchKey(e.key), e]));
  return b.entries.every((e) => {
    const was = names.get(matchKey(e.key));
    return was?.key === e.key && was.value === e.value;
  });
}
