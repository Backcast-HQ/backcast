// A brand's notes as the Notes list and a chart's "Add a note" send and show them (ADR 0053).
// Pure, so it's tested without a database. A note's text is data, shown as text.
import type { NoteInput } from "@backcast/core";
import type { MembershipRole } from "@backcast/db";

/**
 * Who may share a note, and change or delete a shared one: it shows to anyone the brand reports to,
 * as a shared target or a share link does. Any member writes internal ones.
 */
export function canShareNotes(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

/** What a form or a chart sent, as a note's input: only the fields a note has, blanks as none. */
export function noteInputOf(input: unknown): NoteInput {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const blank = (v: unknown) => {
    const t = text(v).trim();
    return t === "" ? null : t;
  };
  return {
    date: text(o.date),
    through: blank(o.through),
    text: text(o.text),
    shared: o.shared === true || o.shared === "yes" || o.shared === "on",
    connection_id: blank(o.connection_id),
    campaign_id: blank(o.campaign_id),
  };
}

/** Whether the person accepted a note draft as drafted, or changed it first. */
export function sameNoteDraft(draft: NoteInput, sent: NoteInput): boolean {
  return (
    draft.date === sent.date &&
    (draft.through ?? null) === (sent.through ?? null) &&
    draft.text.trim() === sent.text.trim() &&
    (draft.shared ?? false) === (sent.shared ?? false) &&
    (draft.connection_id ?? null) === (sent.connection_id ?? null) &&
    (draft.campaign_id ?? null) === (sent.campaign_id ?? null)
  );
}

/** A note's days in words: "Mar 12", or "Mar 1 – 7" for a run. */
export function noteDays(
  date: string,
  through: string | null | undefined,
  format: (from: string, to: string) => string,
): string {
  return format(date, through ?? date);
}
