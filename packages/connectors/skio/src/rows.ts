// Skio subscriptions to rows (ADR 0057). Each subscription line is a row, like one Recharge
// subscription: its own product, variant, price, quantity and prepaid flag, with the
// subscription's status, dates, interval and cancellation reason. Each row is built field by field,
// and the query never asks for anything about a customer, so none of it reaches raw.

import { addDecimals, dayIn, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";
import { instantOf } from "./client.ts";

const instant = z.iso.datetime({ offset: true });
const amountText = z.string().regex(/^\d{1,14}(\.\d{1,6})?$/);
const id = z.string().regex(/^[0-9]{1,30}$/);
const external = z.string().max(100);
const currency = z.string().regex(/^[A-Z]{3}$/);

/** Skio's subscription statuses, and the one each is stored as (ADR 0057). */
export const STATUSES = {
  ACTIVE: "active",
  // In dunning: still live.
  FAILED: "active",
  UNDER_REVIEW: "active",
  PAUSED: "paused",
  CANCELLED: "cancelled", // us-english-ignore: Skio's and the column's own values
} as const;
export const ROW_STATUSES = ["active", "paused", "cancelled"] as const; // us-english-ignore: the column's own value
/** The Skio statuses the snapshot counts: the ones stored as `active`. */
export const ACTIVE_STATUSES = Object.entries(STATUSES)
  .filter(([, status]) => status === "active")
  .map(([skio]) => skio);
export const INTERVAL_UNITS = ["day", "week", "month"] as const;
/** The longest cancellation reason kept, in characters. */
export const REASON_MAX = 200;

export const subscriptionRow = z.object({
  /** The day of its last change, in the connection's zone: where raw keeps it. */
  date: z.iso.date(),
  /** The numeric part of the line's Shopify id. */
  subscriptionId: id,
  /** When it or its subscription last changed, so raw retention never drops one still changing. */
  happenedAt: instant,
  /** When the subscription was created. */
  createdAt: instant,
  /** When the subscription was canceled, or the line removed, whichever came first. */
  canceledAt: instant.nullable(),
  status: z.enum(ROW_STATUSES),
  cancellationReason: z.string().min(1).max(REASON_MAX).nullable(),
  /** The Shopify product and variant ids, '' where Skio has none. */
  productId: external,
  variantId: external,
  productTitle: z.string(),
  variantTitle: z.string(),
  intervalUnit: z.enum(INTERVAL_UNITS),
  intervalFrequency: z.int().positive(),
  isPrepaid: z.boolean(),
  /** Before discounts, for one unit. */
  price: amountText,
  quantity: z.int().nonnegative(),
  currency,
  /** The store's IANA zone, kept for reference. */
  storeTimeZone: z.string().min(1),
});
export type SubscriptionRow = z.infer<typeof subscriptionRow>;

export const snapshotRow = z.object({
  /** The brand's reporting day the run read it. */
  date: z.iso.date(),
  productId: external,
  intervalUnit: z.enum(INTERVAL_UNITS),
  intervalFrequency: z.int().positive(),
  currency,
  activeSubscriptions: z.int().positive(),
  activeQuantity: z.int().nonnegative(),
  /** `price * quantity` summed. */
  activePrice: amountText,
  storeTimeZone: z.string().min(1),
});
export type SnapshotRow = z.infer<typeof snapshotRow>;

/** An amount Skio sends as a JSON number (or a string), as an exact decimal string. */
export function amount(raw: unknown, what: string): string {
  if (raw === null || raw === undefined || raw === "") return "0";
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new PermanentError(`Skio sent ${what} that isn't an amount`);
  // Trimmed with loops rather than regexes, so a long run of zeros stays cheap.
  let whole = match[1] ?? "0";
  let start = 0;
  while (start < whole.length - 1 && whole[start] === "0") start += 1;
  whole = whole.slice(start);
  let fraction = match[2] ?? "";
  let end = fraction.length;
  while (end > 0 && fraction[end - 1] === "0") end -= 1;
  fraction = fraction.slice(0, end);
  if (whole.length > 14 || fraction.length > 6) {
    throw new PermanentError(`Skio sent ${what} beyond what the warehouse holds exactly`);
  }
  return fraction ? `${whole}.${fraction}` : whole;
}

/** A cancellation reason as a category: one line, trimmed, capped, or null with none. */
export function reasonOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  return text === "" ? null : [...text].slice(0, REASON_MAX).join("");
}

/**
 * The numeric id at the end of a Shopify GID of `type`. A subscription line's must be one: the
 * warehouse keeps subscription ids as digits, so a line without one stops the run rather than
 * loosen the column (ADR 0057).
 */
export function lineIdOf(raw: unknown, what: string): string {
  const match =
    typeof raw === "string" ? /^gid:\/\/shopify\/SubscriptionLine\/([0-9]{1,30})$/.exec(raw) : null;
  if (!match?.[1]) {
    throw new PermanentError(
      `Skio sent ${what} without a numeric Shopify subscription line id, which Backcast needs to count it. Report it on the Backcast issue tracker`,
    );
  }
  return match[1];
}

/** A Shopify product's or variant's numeric id, '' where there is none. */
function shopifyIdOf(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const match = /^gid:\/\/shopify\/[A-Za-z]+\/([0-9]{1,30})$/.exec(raw.trim());
  return match?.[1] ?? "";
}

/** A Skio billing interval as Backcast stores it: a year of n is exactly 12n months. */
export function intervalOf(
  unit: string,
  count: number,
  what: string,
): { intervalUnit: SubscriptionRow["intervalUnit"]; intervalFrequency: number } {
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new PermanentError(`Skio sent ${what} with a bad interval count`);
  }
  switch (unit) {
    case "DAY":
      return { intervalUnit: "day", intervalFrequency: count };
    case "WEEK":
      return { intervalUnit: "week", intervalFrequency: count };
    case "MONTH":
      return { intervalUnit: "month", intervalFrequency: count };
    case "YEAR":
      return { intervalUnit: "month", intervalFrequency: 12 * count };
    default:
      throw new PermanentError(`Skio sent ${what} with interval ${unit.slice(0, 40)}`);
  }
}

const looseText = z.string().nullable().optional();
const named = z.object({ platformId: looseText, title: looseText }).loose();

export const lineObject = z
  .object({
    platformId: z.unknown().optional(),
    updatedAt: z.unknown(),
    removedAt: z.unknown().optional(),
    quantity: z.number().int(),
    priceWithoutDiscount: z.unknown(),
    isPrepaid: z.boolean().nullable().optional(),
    ProductVariant: named.extend({ Product: named.nullable().optional() }).nullable().optional(),
  })
  .loose();

export const subscriptionObject = z
  .object({
    id: z.string().min(1),
    status: z.string(),
    createdAt: z.unknown(),
    updatedAt: z.unknown(),
    cancelledAt: z.unknown().optional(), // us-english-ignore: Skio's own field
    currencyCode: looseText,
    BillingPolicy: z
      .object({ interval: z.string(), intervalCount: z.number().int() })
      .loose()
      .nullable()
      .optional(),
    SubscriptionLines: z.array(lineObject),
    CancelFlowSessions: z
      .array(
        z
          .object({
            createdAt: z.unknown(),
            CancelFlowReason: z.object({ reason: z.unknown() }).loose().nullable().optional(),
          })
          .loose(),
      )
      .nullish(),
  })
  .loose();

/** The reason picked in the subscription's latest cancel flow that recorded one. */
function cancelReason(
  sessions: z.infer<typeof subscriptionObject>["CancelFlowSessions"],
  what: string,
): string | null {
  let latest: { at: string; reason: string } | null = null;
  for (const session of sessions ?? []) {
    const reason = reasonOf(session.CancelFlowReason?.reason);
    if (reason === null) continue;
    const at = instantOf(session.createdAt, `${what}'s cancel flow time`) ?? "";
    if (latest === null || at >= latest.at) latest = { at, reason };
  }
  return latest?.reason ?? null;
}

const later = (a: string, b: string | null) => (b !== null && b > a ? b : a);
const earlier = (a: string | null, b: string | null) =>
  a === null ? b : b === null ? a : a < b ? a : b;

/** A subscription from the list as one row per line, each dated its last change in `zone`. */
export function toSubscriptionRows(
  raw: unknown,
  zone: string,
  store: { currency: string; timeZone: string },
): SubscriptionRow[] {
  const parsed = subscriptionObject.safeParse(raw);
  if (!parsed.success) throw new PermanentError("Skio sent a subscription in an unknown shape");
  const s = parsed.data;
  const what = `subscription ${s.id.slice(0, 40)}`;
  const createdAt = instantOf(s.createdAt, `${what}'s createdAt`);
  const updatedAt = instantOf(s.updatedAt, `${what}'s updatedAt`);
  if (createdAt === null || updatedAt === null) {
    throw new PermanentError(`Skio sent ${what} with no createdAt or updatedAt`);
  }
  const status = Object.hasOwn(STATUSES, s.status)
    ? STATUSES[s.status as keyof typeof STATUSES]
    : undefined;
  if (status === undefined) {
    throw new PermanentError(`Skio sent ${what} with status ${s.status.slice(0, 40)}`);
  }
  if (!s.BillingPolicy) throw new PermanentError(`Skio sent ${what} with no billing interval`);
  const interval = intervalOf(s.BillingPolicy.interval, s.BillingPolicy.intervalCount, what);
  const code = (s.currencyCode ?? "").trim().toUpperCase() || store.currency;
  if (!/^[A-Z]{3}$/.test(code)) throw new PermanentError(`Skio sent ${what} in a bad currency`);
  const canceled = status === "cancelled"; // us-english-ignore: the column's own value
  const subscriptionCanceledAt = canceled
    ? instantOf(s.cancelledAt, `${what}'s cancelledAt`) // us-english-ignore: Skio's own field
    : null;
  // Only the subscription's own cancellation has a reason: a line removed from a live one has none.
  const reason = canceled ? cancelReason(s.CancelFlowSessions, what) : null;

  return s.SubscriptionLines.map((line) => {
    const subscriptionId = lineIdOf(line.platformId, `a line of ${what}`);
    const lineWhat = `subscription line ${subscriptionId}`;
    const lineUpdatedAt = instantOf(line.updatedAt, `${lineWhat}'s updatedAt`);
    const removedAt = instantOf(line.removedAt, `${lineWhat}'s removedAt`);
    const happenedAt = later(updatedAt, lineUpdatedAt);
    const variant = line.ProductVariant ?? null;
    return {
      date: dayIn(happenedAt, zone),
      subscriptionId,
      happenedAt,
      createdAt,
      // A removed line cancels that row on the day it was removed (ADR 0057).
      canceledAt: earlier(subscriptionCanceledAt, removedAt),
      status: removedAt !== null ? "cancelled" : status, // us-english-ignore: the column's own value
      cancellationReason: reason,
      productId: shopifyIdOf(variant?.Product?.platformId),
      variantId: shopifyIdOf(variant?.platformId),
      productTitle: (variant?.Product?.title ?? "").trim(),
      variantTitle: (variant?.title ?? "").trim(),
      ...interval,
      isPrepaid: line.isPrepaid === true,
      price: amount(line.priceWithoutDiscount, `${lineWhat}'s price`),
      quantity: Math.max(0, line.quantity),
      currency: code,
      storeTimeZone: store.timeZone,
    };
  });
}

/** Active rows counted by product, interval and currency, dated `date`. */
export function toSnapshotRows(
  active: readonly SubscriptionRow[],
  date: string,
  storeTimeZone: string,
): SnapshotRow[] {
  const groups = new Map<string, SnapshotRow>();
  for (const s of active) {
    const key = JSON.stringify([s.productId, s.intervalUnit, s.intervalFrequency, s.currency]);
    const row = groups.get(key) ?? {
      date,
      productId: s.productId,
      intervalUnit: s.intervalUnit,
      intervalFrequency: s.intervalFrequency,
      currency: s.currency,
      activeSubscriptions: 0,
      activeQuantity: 0,
      activePrice: "0",
      storeTimeZone,
    };
    row.activeSubscriptions += 1;
    row.activeQuantity += s.quantity;
    row.activePrice = addDecimals(row.activePrice, times(s.price, s.quantity));
    groups.set(key, row);
  }
  return [...groups.values()];
}

/** An exact decimal times a whole number. */
function times(value: string, n: number): string {
  const [whole = "0", fraction = ""] = value.split(".");
  const units = BigInt(whole + fraction) * BigInt(n);
  const digits = units.toString().padStart(fraction.length + 1, "0");
  if (fraction.length === 0) return digits;
  const out = `${digits.slice(0, -fraction.length)}.${digits.slice(-fraction.length)}`;
  return out.replace(/\.?0+$/, "") || "0";
}
