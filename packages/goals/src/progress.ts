// How a target is doing: the period it's judged over today, how much of it has passed, and whether
// the value so far meets it or is on pace to. Pure: the caller reads the value so far through the
// semantic layer, over the days this module gives it.
import type { TargetPeriod, TargetRule } from "@backcast/db";

export interface Span {
  from: string;
  to: string;
  /**
   * A whole run with no end date, so far: `to` is yesterday, but the run isn't over, so it's never
   * judged final and has no straight line to pace against.
   */
  ongoing?: boolean;
}

const DAY_MS = 86_400_000;
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const plusDays = (d: string, n: number) => day(ms(d) + n * DAY_MS);
const daysIn = (s: Span) => Math.round((ms(s.to) - ms(s.from)) / DAY_MS) + 1;

/**
 * The days a target is judged over, as of `today` in the brand's zone: this month, this quarter,
 * or the whole engagement or effort, cut to the owner's own dates. Once the owner has ended, it's
 * the last period it ran; before it starts, its first. Null for a whole-period target whose owner
 * has no start.
 */
export function targetSpan(
  period: TargetPeriod,
  today: string,
  owner: { startsOn: string | null; endsOn: string | null },
): Span | null {
  let ref = today;
  if (owner.endsOn && owner.endsOn < ref) ref = owner.endsOn;
  if (owner.startsOn && owner.startsOn > ref) ref = owner.startsOn;
  const d = new Date(ms(ref));
  if (period === "whole") {
    if (!owner.startsOn) return null;
    if (owner.endsOn) return { from: owner.startsOn, to: owner.endsOn };
    // With no end, it runs to yesterday and isn't over; one that hasn't started yet is its first day.
    const yesterday = plusDays(today, -1);
    return {
      from: owner.startsOn,
      to: yesterday > owner.startsOn ? yesterday : owner.startsOn,
      ongoing: true,
    };
  }
  const months = period === "month" ? 1 : 3;
  const first = period === "month" ? d.getUTCMonth() : d.getUTCMonth() - (d.getUTCMonth() % 3);
  const span: Span = {
    from: day(Date.UTC(d.getUTCFullYear(), first, 1)),
    to: day(Date.UTC(d.getUTCFullYear(), first + months, 0)),
  };
  if (owner.startsOn && owner.startsOn > span.from) span.from = owner.startsOn;
  if (owner.endsOn && owner.endsOn < span.to) span.to = owner.endsOn;
  return span.from <= span.to ? span : null;
}

/** The finished days of a span, given the last complete day; null if none has finished. */
export function measuredSpan(span: Span, completeThrough: string): Span | null {
  const to = completeThrough < span.to ? completeThrough : span.to;
  return to >= span.from ? { from: span.from, to } : null;
}

export type TargetStatus =
  /** The period is over and the value met the target. */
  | "met"
  /** The period is over and it didn't. */
  | "missed"
  /** Still running, and the value so far is where it needs to be. */
  | "on_track"
  /** Still running, and it isn't. */
  | "off_track"
  /** Nothing to judge yet: no finished day, or no data. */
  | "no_data";

export interface TargetProgress {
  status: TargetStatus;
  /** The share of the target reached so far, for a metric that adds up over days. */
  share: number | null;
  /** Where the value would be by now on a straight line to the target, for the same metrics. */
  expected: number | null;
  /** Finished days over all days in the span, 0 to 1. */
  elapsed: number;
}

/**
 * Judges a value against a target. `cumulative` says the metric adds up over days (spend, leads):
 * while the period runs, it's judged against a straight line to the target, so a budget to stay
 * below is on track while spend is at or under pace. Any other metric (a rate, a snapshot) is
 * judged by its value as it stands. Once the period is over, every target is judged on the total.
 */
export function assessTarget(input: {
  rule: TargetRule;
  target: number;
  actual: number | null;
  cumulative: boolean;
  span: Span;
  measured: Span | null;
}): TargetProgress {
  const { rule, target, actual, cumulative, span, measured } = input;
  const elapsed = measured ? daysIn(measured) / daysIn(span) : 0;
  const finished = measured !== null && measured.to === span.to && !span.ongoing;
  // A run with no end has no straight line to pace along: it's judged on the value so far.
  const paced = cumulative && !span.ongoing;
  const expected = paced ? target * elapsed : null;
  const share = cumulative && target !== 0 && actual !== null ? actual / target : null;
  if (actual === null || measured === null) return { status: "no_data", share, expected, elapsed };
  const bar = paced && !finished ? target * elapsed : target;
  const good = rule === "stay_below" ? actual <= bar : actual >= bar;
  const status = finished ? (good ? "met" : "missed") : good ? "on_track" : "off_track";
  return { status, share, expected, elapsed };
}

/**
 * The value a target is judged on over a span: the one in force on its last day, from the target's
 * history (latest first, as listTargetVersions gives it). Null if none was in force by then.
 */
export function valueForSpan(
  versions: readonly { value: string; validFrom: string }[],
  span: Span,
  today: string,
): string | null {
  // A run with no end is judged on today's value: it may have been set today, after `to`.
  const on = span.ongoing && today > span.to ? today : span.to;
  return versions.find((v) => v.validFrom <= on)?.value ?? null;
}
