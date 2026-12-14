// The days a person may ask a connection to load again, and how a request is checked. Pure, so
// it's tested without a database; the server action checks every request again with these.
import { z } from "zod";
import { addDays } from "./overview.ts";

/**
 * Twelve months: `BACKFILL_MAX_DAYS` in `@backcast/db`, which the worker enforces. Repeated here
 * because the form is a client component and can't import the database package; a test keeps the
 * two equal.
 */
export const BACKFILL_MAX_DAYS = 365;

/** The quick choices the form offers, each ending yesterday. */
export const BACKFILL_PRESETS = [
  { label: "Last 30 days", days: 30 },
  { label: "Last 3 months", days: 91 },
  { label: "Last 6 months", days: 182 },
  { label: "Last 12 months", days: BACKFILL_MAX_DAYS },
] as const;

/**
 * The earliest and latest days a backfill may ask for, as of `today` in the brand's zone: from
 * twelve months back through yesterday, the last complete day.
 */
export function backfillBounds(today: string): { min: string; max: string } {
  return { min: addDays(today, -BACKFILL_MAX_DAYS), max: addDays(today, -1) };
}

/** A preset's range, ending yesterday. */
export function presetRange(days: number, today: string): { from: string; to: string } {
  const to = addDays(today, -1);
  return { from: addDays(to, -(days - 1)), to };
}

export const backfillForm = z.object({
  slug: z.string().min(1),
  brandId: z.uuid(),
  connectionId: z.uuid(),
  from: z.iso.date(),
  to: z.iso.date(),
});

/** Why a range can't be backfilled, in words for the person; null when it can. */
export function backfillProblem(from: string, to: string, today: string): string | null {
  const { min, max } = backfillBounds(today);
  if (from > to) return "The first day must come before the last.";
  if (to > max) return "The last day can be yesterday at the latest.";
  if (from < min) return "A backfill reaches back twelve months at most.";
  return null;
}
