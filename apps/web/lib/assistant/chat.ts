// What the assistant's chat panel shows (ADR 0024), shared by the server and the browser: a saved
// message as the panel reads it, the events an answer streams, the words for each tool, and an
// answer cut into plain text and flagged numbers. No database or provider here.

import { draftTab, fieldsTabHref } from "../fields-tabs.ts";

/** A tool call as the panel discloses it: which tool, with what input. Never its result. */
export interface ChatToolCall {
  tool: string;
  input: unknown;
}

/** One message in the panel. */
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** For an answer: written by AI (an answer), or by Backcast (a stop or a failure). */
  byModel: boolean;
  model: string | null;
  toolCalls: ChatToolCall[];
  /** The number check, on an answer that was checked. */
  check: ChatCheck | null;
  /** The drafts the answer made (ADR 0037), each shown as a card to open or discard. */
  drafts?: ChatDraft[];
}

/** The kinds of draft an answer makes (ADR 0037). */
export type ChatDraftKind =
  "custom_metric" | "lookup" | "target" | "note" | "field" | "field_change";

/** What a draft's card calls its kind. */
export const DRAFT_KIND_WORDS: Record<ChatDraftKind, string> = {
  custom_metric: "custom metric",
  lookup: "lookup",
  target: "target",
  note: "note",
  field: "field",
  field_change: "field change",
};

/** A draft an answer made, as its card shows it. Its label and summary are the model's words. */
export interface ChatDraft {
  id: string;
  kind: ChatDraftKind;
  label: string;
  summary: string;
  /** Numbers in its text (name, summary, a lookup's names) the check couldn't trace. */
  flagged: number;
  /** A target draft's engagement, whose page opens it. */
  engagementId?: string;
}

/** Why a number is flagged besides not tracing (ADR 0042): it adds sources together. */
export type ChatFlagReason = "adds_sources";

export interface ChatFlag {
  text: string;
  start: number;
  end: number;
  /** Absent for a number that couldn't be checked against the data. */
  reason?: ChatFlagReason;
}

export interface ChatCheck {
  checked: number;
  flagged: ChatFlag[];
  /** The data changed while it answered. */
  stale: boolean;
}

/** What POST /api/assistant streams, one JSON object a line. */
export type ChatEvent =
  | { type: "tool"; tool: string }
  | { type: "answer"; conversationId: string; message: ChatMessage }
  | { type: "refused"; message: string };

const TOOL_WORDS: Record<string, string> = {
  list_brands: "Reading the brand",
  list_metrics: "Reading the metric catalog",
  list_dimensions: "Reading the dimensions",
  query_metrics: "Querying metrics",
  list_efforts: "Reading efforts",
  list_targets: "Reading targets",
  list_target_versions: "Reading target history",
  sync_status: "Checking sync status",
  list_metric_templates: "Reading the metric templates",
  draft_custom_metric: "Drafting a custom metric",
  draft_lookup: "Drafting a lookup",
  draft_target: "Drafting a target",
  draft_note: "Drafting a note",
  draft_field: "Drafting a field",
  draft_field_change: "Drafting a change to a field",
  compute: "Working out a number",
};

/** What the panel says while a tool runs. */
export function toolWords(tool: string): string {
  return TOOL_WORDS[tool] ?? "Reading data";
}

/** Reads a saved message's `checked` column, which may come from an older shape. */
export function readCheck(checked: Record<string, unknown> | null): ChatCheck | null {
  if (!checked || typeof checked.checked !== "number" || !Array.isArray(checked.flagged)) {
    return null;
  }
  const flagged = checked.flagged.flatMap((f: unknown) => {
    if (!f || typeof f !== "object") return [];
    const { text, start, end, reason } = f as Record<string, unknown>;
    if (typeof text !== "string" || typeof start !== "number" || typeof end !== "number") return [];
    // An answer checked before blends became custom metrics (ADR 0045) may say `blend_unnamed`:
    // it reads as a number that didn't check.
    return reason === "adds_sources" ? [{ text, start, end, reason }] : [{ text, start, end }];
  });
  return { checked: checked.checked, flagged, stale: checked.stale === true };
}

/** Reads the drafts saved with an answer's `checked` column; anything malformed is left out. */
export function readDrafts(checked: Record<string, unknown> | null): ChatDraft[] {
  const drafts = checked?.drafts;
  if (!Array.isArray(drafts)) return [];
  return drafts.flatMap((d: unknown) => {
    if (!d || typeof d !== "object") return [];
    const { id, kind, label, summary, flagged, engagementId } = d as Record<string, unknown>;
    if (
      typeof id !== "string" ||
      (kind !== "custom_metric" &&
        kind !== "lookup" &&
        kind !== "target" &&
        kind !== "note" &&
        kind !== "field" &&
        kind !== "field_change") ||
      typeof label !== "string" ||
      typeof summary !== "string" ||
      // A target draft opens on its engagement's page, so it can't be shown without one.
      (kind === "target" && typeof engagementId !== "string")
    ) {
      return [];
    }
    return [
      {
        id,
        kind,
        label,
        summary,
        flagged: typeof flagged === "number" ? flagged : 0,
        ...(kind === "target" && typeof engagementId === "string" ? { engagementId } : {}),
      },
    ];
  });
}

/**
 * Where a draft's card opens it: on the brand's Fields page, as the workspace links to it, at its
 * kind's tab and section, or for a target, on its engagement's page beside the Fields page, at its targets.
 */
export function draftHref(
  fields: string,
  draft: Pick<ChatDraft, "id" | "kind" | "engagementId">,
): string {
  if (draft.kind === "note") {
    return `${fields.replace(/\/fields$/, "")}/notes?draft=${draft.id}#note-draft`;
  }
  if (draft.kind === "field" || draft.kind === "field_change") {
    // Fields is the page's own tab, so its address has no query of its own.
    return `${fieldsTabHref(fields, "fields")}?draft=${draft.id}#field-draft`;
  }
  if (draft.kind === "target") {
    const brand = fields.replace(/\/fields$/, "");
    return `${brand}/engagements/${draft.engagementId ?? ""}?draft=${draft.id}#targets`;
  }
  // On its kind's tab, at its section, where the page opens it.
  const tab = draftTab(draft.kind === "lookup" ? "lookup" : "custom_metric");
  return `${fieldsTabHref(fields, tab)}&draft=${draft.id}#${tab === "lookups" ? "lookups" : "custom-metrics"}`;
}

/** What a flagged number says to a screen reader, after it. */
export function flagWords(reason: ChatFlagReason | undefined): string {
  if (reason === "adds_sources") return "(combines sources)";
  return "(not checked)";
}

/** An answer as runs of plain text and flagged numbers, in order. Bad spans are left plain. */
export function flagRuns(
  text: string,
  flagged: readonly { start: number; end: number; reason?: ChatFlagReason }[],
): { text: string; flagged: boolean; reason?: ChatFlagReason }[] {
  const runs: { text: string; flagged: boolean; reason?: ChatFlagReason }[] = [];
  let at = 0;
  for (const f of [...flagged].sort((a, b) => a.start - b.start)) {
    if (f.start < at || f.end <= f.start || f.end > text.length) continue;
    if (f.start > at) runs.push({ text: text.slice(at, f.start), flagged: false });
    runs.push({
      text: text.slice(f.start, f.end),
      flagged: true,
      ...(f.reason ? { reason: f.reason } : {}),
    });
    at = f.end;
  }
  if (at < text.length) runs.push({ text: text.slice(at), flagged: false });
  return runs;
}

/** The line under an answer that says how its numbers checked out. */
export function checkSummary(check: ChatCheck | null): string | null {
  if (!check) return null;
  const n = check.flagged.filter((f) => !f.reason).length;
  const adds = check.flagged.filter((f) => f.reason === "adds_sources").length;
  const parts: string[] = [];
  const count = (k: number) => `${k} ${k === 1 ? "number" : "numbers"}`;
  if (n > 0) {
    parts.push(
      `${count(n)} couldn't be checked against the data. Check ${n === 1 ? "it" : "them"} before you pass ${n === 1 ? "it" : "them"} on.`,
    );
  }
  if (adds > 0) {
    parts.push(
      `${count(adds)} ${adds === 1 ? "combines" : "combine"} different sources, which Backcast never does on its own. Use each source's own number, or a custom metric your team built.`,
    );
  }
  if (check.flagged.length === 0 && check.checked > 0) {
    parts.push(
      `${check.checked === 1 ? "Its number matches" : `All ${check.checked} numbers match`} the data.`,
    );
  }
  if (check.stale) parts.push("The data changed while it answered, so this may be out of date.");
  return parts.length > 0 ? parts.join(" ") : null;
}

/**
 * Whether a request to ask came from the app's own pages: a JSON body (a cross-site form can't
 * send one without a preflight the route never answers), and no browser's word that it came from
 * another site.
 */
export function fromThisSite(headers: Headers): boolean {
  if (!headers.get("content-type")?.startsWith("application/json")) return false;
  const site = headers.get("sec-fetch-site");
  return site === null || site === "same-origin";
}
