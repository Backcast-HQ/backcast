// A backfill job: a range a person asked for, read a piece at a time, newest first, each piece a
// sync of the connection in backfill mode. It stops at the first piece that doesn't go through, so
// a failing platform isn't asked for a year of history, and hands back what's left if it runs out
// of time, so it can be queued again.
import type { DateWindow } from "@backcast/connectors-sdk";
import { rangePieces } from "./backfill.ts";
import type { SyncOutcome } from "./sync.ts";

export interface BackfillOutcome {
  /** Why it stopped early, or undefined when it read the whole range. */
  stopped?: "skipped" | "failed" | "out_of_time";
  /** The days not yet read, when it ran out of time. */
  left?: DateWindow;
  /** Raw rows landed across every piece. */
  rows: number;
}

export async function runBackfill(
  range: DateWindow,
  signal: AbortSignal,
  sync: (piece: DateWindow) => Promise<SyncOutcome>,
): Promise<BackfillOutcome> {
  let rows = 0;
  for (const piece of rangePieces(range)) {
    if (signal.aborted) {
      return { stopped: "out_of_time", left: { from: range.from, to: piece.to }, rows };
    }
    let outcome: SyncOutcome;
    try {
      outcome = await sync(piece);
    } catch (error) {
      // Cut off mid-piece: that piece and the older ones are left. Anything else is the job's.
      if (!signal.aborted) throw error;
      return { stopped: "out_of_time", left: { from: range.from, to: piece.to }, rows };
    }
    if (outcome.skipped !== undefined) return { stopped: "skipped", rows };
    rows += outcome.streams.reduce((n, s) => n + s.rows, 0);
    // Cut off inside the piece's last stream: the sync returns, but its read stopped short, so
    // the piece is read again with the rest.
    if (signal.aborted) {
      return { stopped: "out_of_time", left: { from: range.from, to: piece.to }, rows };
    }
    if (outcome.streams.some((s) => s.status !== "ok")) return { stopped: "failed", rows };
  }
  return { rows };
}
