/**
 * The report builder's autosave and history, in words and rules the builder and its tests share
 * (ADR 0019, draft and publish).
 */

/** How long the builder waits after the last edit before it saves the draft. */
export const AUTOSAVE_MS = 1000;

/**
 * Whether the builder should save the draft by itself now. Never while a save is on its way, after
 * a conflict or a deleted report (the person's edits stay on the page instead), or when the report
 * couldn't be saved as it is: an empty name or a definition with problems waits for the person,
 * and Save says why. After a failed save (`failed`: nothing edited since), it waits for the next
 * edit or Save rather than trying again every second.
 */
export function autosaveDue(state: {
  dirty: boolean;
  saving: boolean;
  stopped: boolean;
  name: string;
  valid: boolean;
  failed: boolean;
}): boolean {
  return (
    state.dirty &&
    !state.saving &&
    !state.stopped &&
    !state.failed &&
    state.valid &&
    state.name.trim().length > 0
  );
}

/** What a history entry was, in words: "Version 3 published", "Restored", or "Draft saved". */
export function historyLabel(
  entry: {
    version: number | null;
    restoredFrom: string | null;
    savedBy?: string | null;
    templateVersion?: number | null;
    proposedVersion?: number | null;
    byBackcast?: boolean;
  },
  /** The template version the report follows: a proposal no newer than it was used or passed over. */
  follows: number | null = null,
) {
  // A template's entries (ADR 0019): no member saved them, and they carry the template's version.
  // Only while the report still follows the template: a detached report reviews nothing.
  if (entry.proposedVersion != null && follows !== null && entry.proposedVersion > follows) {
    return `Template version ${entry.proposedVersion}, waiting for review`;
  }
  // The move to sources (ADR 0042): Backcast's own change, which no member made.
  if (entry.byBackcast) {
    return entry.version !== null
      ? `Metrics by source: version ${entry.version} published`
      : "Metrics by source: draft updated";
  }
  if (entry.savedBy === null && entry.templateVersion != null) {
    return entry.version !== null
      ? `Template update: version ${entry.version} published`
      : `Template update: version ${entry.templateVersion}`;
  }
  if (entry.version !== null) return `Version ${entry.version} published`;
  if (entry.restoredFrom !== null) return "Restored an earlier version";
  return "Draft saved";
}

/** When and by whom, as one line: "Dec 10, 2026, 1:05 PM by Sam". */
export function historyWhen(
  entry: {
    savedAt: string;
    savedBy: string | null;
    templateVersion?: number | null;
    byBackcast?: boolean;
  },
  locale?: string,
  timeZone?: string,
): string {
  const when = new Intl.DateTimeFormat(locale ?? "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(new Date(entry.savedAt));
  if (entry.savedBy) return `${when} by ${entry.savedBy}`;
  if (entry.byBackcast) return `${when} by Backcast`;
  // No one named: the template wrote it, or the member who saved it has left the workspace.
  return entry.templateVersion != null ? when : `${when} by a removed member`;
}
