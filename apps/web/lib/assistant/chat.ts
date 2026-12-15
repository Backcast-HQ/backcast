// What the assistant's chat panel shows (ADR 0024), shared by the server and the browser: a saved
// message as the panel reads it, the events an answer streams, the words for each tool, and an
// answer cut into plain text and flagged numbers. No database or provider here.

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
}

/**
 * Why a number is flagged besides not tracing (ADR 0042): it adds sources together, or it's a
 * team's blend stated without saying so, with its parts' sources.
 */
export type ChatFlagReason = "adds_sources" | "blend_unnamed";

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
    return reason === "adds_sources" || reason === "blend_unnamed"
      ? [{ text, start, end, reason }]
      : [{ text, start, end }];
  });
  return { checked: checked.checked, flagged, stale: checked.stale === true };
}

/** What a flagged number says to a screen reader, after it. */
export function flagWords(reason: ChatFlagReason | undefined): string {
  if (reason === "adds_sources") return "(combines sources)";
  if (reason === "blend_unnamed") return "(a blend, not named as one)";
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
  const unnamed = check.flagged.filter((f) => f.reason === "blend_unnamed").length;
  const parts: string[] = [];
  const count = (k: number) => `${k} ${k === 1 ? "number" : "numbers"}`;
  if (n > 0) {
    parts.push(
      `${count(n)} couldn't be checked against the data. Check ${n === 1 ? "it" : "them"} before you pass ${n === 1 ? "it" : "them"} on.`,
    );
  }
  if (adds > 0) {
    parts.push(
      `${count(adds)} ${adds === 1 ? "combines" : "combine"} different sources, which Backcast never does on its own. Use each source's own number, or a blend your team built.`,
    );
  }
  if (unnamed > 0) {
    parts.push(
      `${count(unnamed)} ${unnamed === 1 ? "is" : "are"} your team's blend, but the answer doesn't call ${unnamed === 1 ? "it" : "them"} a blend with ${unnamed === 1 ? "its" : "their"} parts' sources.`,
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
