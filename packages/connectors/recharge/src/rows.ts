// Recharge objects to rows. Each row is built field by field from what Backcast reports on, so
// nothing about a customer (customer, address and order ids, emails, names, UTM tags, payment
// details, the customer's own cancellation comments) ever reaches raw (ADR 0048).

import { addDecimals, dayIn, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";
import { instantOf } from "./client.ts";

const instant = z.iso.datetime({ offset: true });
const amountText = z.string().regex(/^\d{1,14}(\.\d{1,6})?$/);
const id = z.string().regex(/^[0-9]{1,30}$/);
const external = z.string().max(100);
const currency = z.string().regex(/^[A-Z]{3}$/);

/** Recharge's subscription statuses, as its API spells them. */
export const SUBSCRIPTION_STATUSES = ["active", "cancelled", "expired"] as const; // us-english-ignore: Recharge's own values
/** The charges that took money: the only ones that land (ADR 0048). */
export const LANDED_CHARGE_STATUSES = ["success", "refunded", "partially_refunded"] as const;
export const INTERVAL_UNITS = ["day", "week", "month"] as const;
/** The longest cancellation reason kept, in characters. */
export const REASON_MAX = 200;

export const subscriptionRow = z.object({
  /** The day of its last change, in the connection's zone: where raw keeps it. */
  date: z.iso.date(),
  subscriptionId: id,
  /** When it last changed (`updated_at`), so raw retention never drops one still changing. */
  happenedAt: instant,
  createdAt: instant,
  /** `cancelled_at`; Recharge clears it when a subscription is reactivated. */
  canceledAt: instant.nullable(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  cancellationReason: z.string().min(1).max(REASON_MAX).nullable(),
  /** The store platform's ids, '' where Recharge has none. */
  productId: external,
  variantId: external,
  productTitle: z.string(),
  variantTitle: z.string(),
  intervalUnit: z.enum(INTERVAL_UNITS),
  intervalFrequency: z.int().positive(),
  isPrepaid: z.boolean(),
  /** Before discounts, tax and shipping, for one unit. */
  price: amountText,
  quantity: z.int().nonnegative(),
  currency,
  /** The store's IANA zone, kept for reference. */
  storeTimeZone: z.string().min(1),
});
export type SubscriptionRow = z.infer<typeof subscriptionRow>;

export const chargeRow = z.object({
  /** The day it was processed, in the connection's zone. */
  date: z.iso.date(),
  chargeId: id,
  processedAt: instant,
  chargeType: z.enum(["checkout", "recurring"]),
  status: z.enum(LANDED_CHARGE_STATUSES),
  currency,
  subtotalPrice: amountText,
  totalDiscounts: amountText,
  totalTax: amountText,
  /** `shipping_lines[].price` summed. */
  shipping: amountText,
  totalRefunds: amountText,
  totalPrice: amountText,
  /** Line items' `total_price` less `tax_due`, summed by `purchase_item_type`. */
  subscriptionLines: amountText,
  onetimeLines: amountText,
  storeTimeZone: z.string().min(1),
});
export type ChargeRow = z.infer<typeof chargeRow>;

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

/** An amount Recharge sends as a string or a JSON number, as an exact decimal string. */
export function amount(raw: unknown, what: string): string {
  if (raw === null || raw === undefined || raw === "") return "0";
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new PermanentError(`Recharge sent ${what} that isn't an amount`);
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
    throw new PermanentError(`Recharge sent ${what} beyond what the warehouse holds exactly`);
  }
  return fraction ? `${whole}.${fraction}` : whole;
}

/** `a - b` for exact decimal strings; never below 0, which would be a broken charge. */
function less(a: string, b: string, what: string): string {
  const out = addDecimals(a, b === "0" ? "0" : `-${b}`);
  if (out.startsWith("-")) throw new PermanentError(`Recharge sent ${what} below 0`);
  return out;
}

/** The product's or variant's id on the store platform, '' where there is none. */
function externalId(raw: unknown): string {
  const value =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>).ecommerce : undefined;
  if (value === null || value === undefined) return "";
  const text = String(value).trim();
  return text.length <= 100 ? text : text.slice(0, 100);
}

/** A cancellation reason as a category: one line, trimmed, capped, or null with none. */
export function reasonOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  return text === "" ? null : [...text].slice(0, REASON_MAX).join("");
}

const looseText = z.string().nullable().optional();

export const subscriptionObject = z
  .object({
    id: z.union([z.number().int().nonnegative(), id]).transform(String),
    created_at: z.unknown(),
    updated_at: z.unknown(),
    cancelled_at: z.unknown().optional(), // us-english-ignore: Recharge's own field
    status: z.string(),
    cancellation_reason: z.unknown().optional(),
    external_product_id: z.unknown().optional(),
    external_variant_id: z.unknown().optional(),
    product_title: looseText,
    title: looseText,
    variant_title: looseText,
    order_interval_unit: z.string(),
    order_interval_frequency: z.union([z.number().int(), z.string().regex(/^\d+$/)]),
    is_prepaid: z.boolean().nullable().optional(),
    price: z.unknown(),
    quantity: z.union([z.number().int(), z.string().regex(/^\d+$/)]),
    presentment_currency: z.string().nullable().optional(),
  })
  .loose();

/** A subscription from the list as a row, its day the day it last changed in `zone`. */
export function toSubscriptionRow(
  raw: unknown,
  zone: string,
  store: { currency: string; timeZone: string },
): SubscriptionRow {
  const parsed = subscriptionObject.safeParse(raw);
  if (!parsed.success) throw new PermanentError("Recharge sent a subscription in an unknown shape");
  const s = parsed.data;
  const what = `subscription ${s.id}`;
  const createdAt = instantOf(s.created_at, `${what}'s created_at`);
  const updatedAt = instantOf(s.updated_at, `${what}'s updated_at`);
  if (createdAt === null || updatedAt === null) {
    throw new PermanentError(`Recharge sent ${what} with no created_at or updated_at`);
  }
  const status = s.status.toLowerCase();
  if (!(SUBSCRIPTION_STATUSES as readonly string[]).includes(status)) {
    throw new PermanentError(`Recharge sent ${what} with status ${s.status.slice(0, 40)}`);
  }
  const unit = s.order_interval_unit.toLowerCase();
  if (!(INTERVAL_UNITS as readonly string[]).includes(unit)) {
    throw new PermanentError(`Recharge sent ${what} with interval ${unit.slice(0, 40)}`);
  }
  const frequency = Number(s.order_interval_frequency);
  const quantity = Number(s.quantity);
  if (!Number.isSafeInteger(frequency) || frequency < 1 || !Number.isSafeInteger(quantity)) {
    throw new PermanentError(`Recharge sent ${what} with a bad interval or quantity`);
  }
  const code = (s.presentment_currency ?? "").trim().toUpperCase() || store.currency;
  if (!/^[A-Z]{3}$/.test(code)) throw new PermanentError(`Recharge sent ${what} in a bad currency`);
  return {
    date: dayIn(updatedAt, zone),
    subscriptionId: s.id,
    happenedAt: updatedAt,
    createdAt,
    canceledAt: instantOf(s.cancelled_at, `${what}'s cancelled_at`), // us-english-ignore: Recharge's own field
    status: status as SubscriptionRow["status"],
    cancellationReason: reasonOf(s.cancellation_reason),
    productId: externalId(s.external_product_id),
    variantId: externalId(s.external_variant_id),
    productTitle: (s.product_title ?? s.title ?? "").trim(),
    variantTitle: (s.variant_title ?? "").trim(),
    intervalUnit: unit as SubscriptionRow["intervalUnit"],
    intervalFrequency: frequency,
    isPrepaid: s.is_prepaid === true,
    price: amount(s.price, `${what}'s price`),
    quantity: Math.max(0, quantity),
    currency: code,
    storeTimeZone: store.timeZone,
  };
}

export const chargeObject = z
  .object({
    id: z.union([z.number().int().nonnegative(), id]).transform(String),
    processed_at: z.unknown().optional(),
    status: z.string(),
    type: z.string().nullable().optional(),
    currency: z.string().nullable().optional(),
    subtotal_price: z.unknown().optional(),
    total_discounts: z.unknown().optional(),
    total_tax: z.unknown().optional(),
    total_refunds: z.unknown().optional(),
    total_price: z.unknown().optional(),
    shipping_lines: z.array(z.object({ price: z.unknown().optional() }).loose()).nullish(),
    line_items: z
      .array(
        z
          .object({
            purchase_item_type: z.string().nullable().optional(),
            total_price: z.unknown().optional(),
            tax_due: z.unknown().optional(),
          })
          .loose(),
      )
      .nullish(),
  })
  .loose();

/**
 * A charge from the list as a row, its day the day it was processed in `zone`; null for a charge
 * that took no money (queued, skipped, failed, pending), which never lands.
 */
export function toChargeRow(
  raw: unknown,
  zone: string,
  store: { currency: string; timeZone: string },
): ChargeRow | null {
  const parsed = chargeObject.safeParse(raw);
  if (!parsed.success) throw new PermanentError("Recharge sent a charge in an unknown shape");
  const c = parsed.data;
  const what = `charge ${c.id}`;
  const status = c.status.toLowerCase();
  if (!(LANDED_CHARGE_STATUSES as readonly string[]).includes(status)) return null;
  const processedAt = instantOf(c.processed_at, `${what}'s processed_at`);
  if (processedAt === null)
    throw new PermanentError(`Recharge sent ${what} paid with no processed_at`);
  const type = (c.type ?? "").toLowerCase();
  if (type !== "checkout" && type !== "recurring") {
    throw new PermanentError(`Recharge sent ${what} of type ${type.slice(0, 40)}`);
  }
  const code = (c.currency ?? "").trim().toUpperCase() || store.currency;
  if (!/^[A-Z]{3}$/.test(code)) throw new PermanentError(`Recharge sent ${what} in a bad currency`);
  let shipping = "0";
  for (const line of c.shipping_lines ?? []) {
    shipping = addDecimals(shipping, amount(line.price, `${what}'s shipping`));
  }
  const lines = { subscription: "0", onetime: "0" };
  for (const item of c.line_items ?? []) {
    const kind = (item.purchase_item_type ?? "").toLowerCase();
    if (kind !== "subscription" && kind !== "onetime") continue;
    const net = less(
      amount(item.total_price, `${what}'s line total`),
      amount(item.tax_due, `${what}'s line tax`),
      `${what}'s line total less its tax`,
    );
    lines[kind] = addDecimals(lines[kind], net);
  }
  return {
    date: dayIn(processedAt, zone),
    chargeId: c.id,
    processedAt,
    chargeType: type,
    status: status as ChargeRow["status"],
    currency: code,
    subtotalPrice: amount(c.subtotal_price, `${what}'s subtotal`),
    totalDiscounts: amount(c.total_discounts, `${what}'s discounts`),
    totalTax: amount(c.total_tax, `${what}'s tax`),
    shipping,
    totalRefunds: amount(c.total_refunds, `${what}'s refunds`),
    totalPrice: amount(c.total_price, `${what}'s total`),
    subscriptionLines: lines.subscription,
    onetimeLines: lines.onetime,
    storeTimeZone: store.timeZone,
  };
}

/** Active subscriptions counted by product, interval and currency, dated `date`. */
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
