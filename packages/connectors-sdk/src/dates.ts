// Calendar-date arithmetic on YYYY-MM-DD strings. Dates here are reporting days, not instants,
// so everything is done in UTC to avoid local-time surprises.

import type { StreamGrain } from "./types.ts";

export type DateString = string;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateString(value: string): value is DateString {
  return DATE.test(value) && toDate(value).toISOString().slice(0, 10) === value;
}

function toDate(value: DateString): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/**
 * An IANA zone name, such as `America/Los_Angeles`: each part capitalized, and never an offset
 * like `-08:00`, which ignores DST. Current names and their aliases both pass, because ICU
 * resolves some current names to old aliases (`Asia/Kolkata` to `Asia/Calcutta`) and platforms
 * report either.
 */
export function isTimeZone(zone: string): boolean {
  if (!/^[A-Z][A-Za-z_]*(\/[A-Z0-9][A-Za-z0-9_+-]*)*$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The calendar day an ISO instant falls on in an IANA time zone. */
export function dayIn(instant: string, timeZone: string): DateString {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant)) as DateString;
}

export function addDays(date: DateString, days: number): DateString {
  const d = toDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: DateString, to: DateString): number {
  return Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000);
}

/** The first day of the period `date` falls in: the Monday of its ISO week, or the 1st. */
export function periodStart(date: DateString, grain: StreamGrain): DateString {
  if (grain === "month") return `${date.slice(0, 7)}-01`;
  if (grain !== "week") return date;
  const weekday = toDate(date).getUTCDay(); // 0 is Sunday
  return addDays(date, -((weekday + 6) % 7));
}

/** An inclusive range of reporting days. */
export interface DateWindow {
  from: DateString;
  to: DateString;
}
