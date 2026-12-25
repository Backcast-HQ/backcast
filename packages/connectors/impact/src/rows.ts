// Impact.com's actions, counted per brand day, partner, state and currency in memory (ADR 0056).
// Only the fields counted are read out of each action: the order id, customer id, location, IP
// address, promo code, shared id and note are never copied into a row or a log, so nothing about a
// customer reaches raw.

import {
  addDays,
  addDecimals,
  dayIn,
  PermanentError,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";

/** affiliate_action_daily: a brand day's actions of one partner, state and currency. */
export const actionDayRow = z.object({
  date: z.iso.date(),
  partnerId: z.string().min(1).max(100),
  /** The partner's latest name in the run; '' where Impact gave none. */
  partnerName: z.string().max(500),
  state: z.enum(["pending", "approved", "reversed"]),
  currency: z.string().regex(/^[A-Z]{3}$/),
  actions: z.int().positive(),
  saleAmount: z.string().regex(/^-?\d{1,14}(\.\d{1,6})?$/),
  commission: z.string().regex(/^-?\d{1,14}(\.\d{1,6})?$/),
});
export type ActionDayRow = z.infer<typeof actionDayRow>;

/**
 * The most brand days one Actions request asks for. Impact refuses a range over 45 days; 44 whole
 * days stay under it even across a change of offset, which lengthens a day by an hour.
 */
export const RANGE_DAYS = 44;

const money = z.union([z.number(), z.string()]).nullable().optional();
const anyId = z.union([z.string(), z.number()]).nullable().optional();

/** What an action is read for; every other field Impact sends stays in the body and is dropped. */
const actionBody = z
  .object({
    Id: z.union([z.string(), z.number()]),
    MediaPartnerId: anyId,
    MediaPartnerName: z.string().nullable().optional(),
    State: z.string(),
    Currency: z.string().nullable().optional(),
    EventDate: z.string(),
    Amount: money,
    Payout: money,
  })
  .loose();

const STATES: Readonly<Record<string, ActionDayRow["state"]>> = {
  PENDING: "pending",
  APPROVED: "approved",
  REVERSED: "reversed",
};

const DECIMAL = /^-?\d{1,14}(\.\d{1,6})?$/;
const OFFSET = /(Z|[+-]\d{2}:?\d{2})$/;

/**
 * An amount Impact gives as a number or a decimal string, as an exact decimal string; "0" when
 * unset (an action with no sale, such as a lead). Kept to six places, never through a float sum.
 */
export function amountOf(raw: unknown, what: string): string {
  if (raw === null || raw === undefined || raw === "") return "0";
  let text: string;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) throw new PermanentError(`Impact sent ${what} that isn't a number`);
    text = String(Math.round(raw * 1_000_000) / 1_000_000);
  } else if (typeof raw === "string") {
    text = raw.trim();
  } else {
    throw new PermanentError(`Impact sent ${what} that isn't a number`);
  }
  // A float's string form can be in exponent form for tiny values: those round to 0.
  if (/^-?\d+(\.\d+)?e-\d+$/i.test(text)) return "0";
  const [whole = "", fraction] = text.split(".");
  const cut = fraction === undefined ? whole : `${whole}.${fraction.slice(0, 6)}`;
  if (!DECIMAL.test(cut)) throw new PermanentError(`Impact sent ${what} that isn't a number`);
  return cut;
}

/** The UTC offset of a zone at an instant, in minutes east of UTC. */
function offsetMinutes(timeZone: string, ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((local - Math.floor(ms / 1000) * 1000) / 60_000);
}

/** The instant a wall-clock time in a zone falls on, as epoch milliseconds. */
function wallTimeIn(wall: string, timeZone: string): number {
  const asUtc = Date.parse(`${wall}Z`);
  let ms = asUtc - offsetMinutes(timeZone, asUtc) * 60_000;
  // Once more, for a wall time near a change of offset.
  ms = asUtc - offsetMinutes(timeZone, ms) * 60_000;
  return ms;
}

/** A local time as ISO 8601 with its zone's offset at that instant: `2026-03-08T00:00:00-07:00`. */
function withOffset(ms: number, timeZone: string): string {
  const offset = offsetMinutes(timeZone, ms);
  const local = new Date(ms + offset * 60_000).toISOString().slice(0, 19);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${local}${sign}${hh}:${mm}`;
}

/**
 * The `ActionDateStart` and `ActionDateEnd` covering a range's brand days exactly, as date-times
 * with the brand zone's offsets, so Impact's own zone doesn't move a day's edges.
 */
export function rangeParams(range: DateWindow, timeZone: string): Record<string, string> {
  return {
    ActionDateStart: withOffset(wallTimeIn(`${range.from}T00:00:00`, timeZone), timeZone),
    ActionDateEnd: withOffset(wallTimeIn(`${range.to}T23:59:59`, timeZone), timeZone),
  };
}

/** A window split into ranges of at most RANGE_DAYS brand days, oldest first. */
export function ranges(window: DateWindow): DateWindow[] {
  const out: DateWindow[] = [];
  for (let from = window.from; from <= window.to; from = addDays(from, RANGE_DAYS)) {
    const to = addDays(from, RANGE_DAYS - 1);
    out.push({ from, to: to < window.to ? to : window.to });
  }
  return out;
}

/** An action's event time as an ISO instant. Without an offset it can't be put on a day. */
export function eventInstant(raw: string): string {
  const value = raw.trim();
  const ms = Date.parse(value);
  if (!OFFSET.test(value) || !Number.isFinite(ms)) {
    throw new PermanentError("Impact sent an action's event date without a time zone offset");
  }
  return new Date(ms).toISOString();
}

/** Counts actions per brand day, partner, state and currency, each action once. */
export class ActionCounter {
  private readonly days = new Map<string, ActionDayRow>();
  private readonly names = new Map<string, { at: string; name: string }>();
  private readonly seen = new Set<string>();

  constructor(
    private readonly window: DateWindow,
    private readonly timeZone: string,
  ) {}

  /** Adds one action from Impact's list; one outside the window, or seen already, doesn't count. */
  add(raw: unknown): void {
    const parsed = actionBody.safeParse(raw);
    if (!parsed.success) throw new PermanentError("Impact answered an action in an unknown shape");
    const a = parsed.data;
    // A list sorted newest first can shift while it's paged: an action is counted once.
    const actionId = String(a.Id);
    if (this.seen.has(actionId)) return;
    this.seen.add(actionId);
    const at = eventInstant(a.EventDate);
    const date = dayIn(at, this.timeZone);
    if (date < this.window.from || date > this.window.to) return;
    const state = STATES[a.State.trim().toUpperCase()];
    if (!state) throw new PermanentError("Impact sent an action in a state Backcast doesn't know");
    const partnerId =
      a.MediaPartnerId === null || a.MediaPartnerId === undefined
        ? ""
        : String(a.MediaPartnerId).trim();
    if (partnerId === "" || partnerId.length > 100) {
      throw new PermanentError("Impact sent an action without a partner");
    }
    const currency = (a.Currency ?? "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new PermanentError("Impact sent an action without a currency");
    }
    // A partner is named by its latest action's name, whatever order the ranges are read in.
    const name = (a.MediaPartnerName ?? "").trim().slice(0, 500);
    const known = this.names.get(partnerId);
    if (name !== "" && (!known || at > known.at)) this.names.set(partnerId, { at, name });
    const key = JSON.stringify([date, partnerId, state, currency]);
    const row = this.days.get(key) ?? {
      date,
      partnerId,
      partnerName: "",
      state,
      currency,
      actions: 0,
      saleAmount: "0",
      commission: "0",
    };
    row.actions += 1;
    row.saleAmount = addDecimals(row.saleAmount, amountOf(a.Amount, "a sale amount"));
    row.commission = addDecimals(row.commission, amountOf(a.Payout, "a payout"));
    this.days.set(key, row);
  }

  /** The day rows, each partner named by its latest name in the run. */
  rows(): ActionDayRow[] {
    return [...this.days.values()].map((r) => ({
      ...r,
      partnerName: this.names.get(r.partnerId)?.name ?? "",
    }));
  }
}
