// Recharge streams into wh (ADR 0048). Subscriptions and charges are records, replaced whole by id
// whenever Recharge changes them, on the brand's reporting days computed here from their instants;
// the active subscriptions land as a snapshot on the day read. Nothing about a customer is in the
// rows. Recharge is its own source: none of this binds store revenue or orders.
import { dayIn } from "@backcast/connectors-sdk";
import {
  subscriptionCharges,
  subscriptionProducts,
  subscriptions,
  subscriptionSnapshot,
} from "@backcast/db";
import { z } from "zod";
import { defineWhGroupMapping } from "../groups.ts";
import { defineWhMapping } from "../wh.ts";

const instant = z.iso.datetime({ offset: true });
const amount = z.string().regex(/^\d{1,14}(\.\d{1,6})?$/);
const id = z.string().regex(/^[0-9]{1,30}$/);
const external = z.string().max(100);
const currency = z.string().regex(/^[A-Z]{3}$/);
const intervalUnit = z.enum(["day", "week", "month"]);

/** subscriptions: one row per subscription changed, dated its last change, restated by id. */
export const subscriptionRecord = z.object({
  date: z.iso.date(),
  subscriptionId: id,
  /** When it last changed: the record's instant. */
  happenedAt: instant,
  createdAt: instant,
  canceledAt: instant.nullable(),
  status: z.enum(["active", "cancelled", "expired"]), // us-english-ignore: Recharge's own values
  cancellationReason: z.string().min(1).max(200).nullable(),
  productId: external,
  variantId: external,
  productTitle: z.string(),
  variantTitle: z.string(),
  intervalUnit,
  intervalFrequency: z.int().positive(),
  isPrepaid: z.boolean(),
  price: amount,
  quantity: z.int().nonnegative(),
  currency,
  /** The store's zone, kept for reference. */
  storeTimeZone: z.string().min(1),
});

/** charges: one row per charge that took money, dated when it was processed, restated by id. */
export const chargeRecord = z.object({
  date: z.iso.date(),
  chargeId: id,
  processedAt: instant,
  chargeType: z.enum(["checkout", "recurring"]),
  status: z.enum(["success", "refunded", "partially_refunded"]),
  currency,
  subtotalPrice: amount,
  totalDiscounts: amount,
  totalTax: amount,
  shipping: amount,
  totalRefunds: amount,
  totalPrice: amount,
  subscriptionLines: amount,
  onetimeLines: amount,
  storeTimeZone: z.string().min(1),
});

/** subscription_snapshot: active subscriptions on the day read, by product, interval, currency. */
export const subscriptionSnapshotRow = z.object({
  date: z.iso.date(),
  productId: external,
  intervalUnit,
  intervalFrequency: z.int().positive(),
  currency,
  activeSubscriptions: z.int().positive(),
  activeQuantity: z.int().nonnegative(),
  activePrice: amount,
  storeTimeZone: z.string().min(1),
});

export const rechargeSubscriptions = defineWhGroupMapping({
  provider: "recharge",
  stream: "subscriptions",
  table: subscriptions,
  group: subscriptions.subscriptionId,
  payload: subscriptionRecord,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      subscriptionId: row.subscriptionId,
      createdAt: new Date(row.createdAt),
      reportDate: dayIn(row.createdAt, ctx.reportTz),
      canceledAt: row.canceledAt === null ? null : new Date(row.canceledAt),
      canceledReportDate: row.canceledAt === null ? null : dayIn(row.canceledAt, ctx.reportTz),
      status: row.status,
      cancellationReason: row.cancellationReason,
      productId: row.productId,
      variantId: row.variantId,
      intervalUnit: row.intervalUnit,
      intervalFrequency: row.intervalFrequency,
      isPrepaid: row.isPrepaid,
      price: row.price,
      quantity: row.quantity,
      currency: row.currency,
      sourceTz: row.storeTimeZone,
      reportTz: ctx.reportTz,
      runId: ctx.runId,
    },
  ],
  dimension: {
    table: subscriptionProducts,
    key: [
      subscriptionProducts.workspaceId,
      subscriptionProducts.connectionId,
      subscriptionProducts.productId,
      subscriptionProducts.variantId,
    ],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        productId: row.productId,
        variantId: row.variantId,
        title: row.productTitle,
        variantTitle: row.variantTitle,
      },
    ],
  },
});

export const rechargeCharges = defineWhGroupMapping({
  provider: "recharge",
  stream: "charges",
  table: subscriptionCharges,
  group: subscriptionCharges.chargeId,
  payload: chargeRecord,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      chargeId: row.chargeId,
      processedAt: new Date(row.processedAt),
      reportDate: dayIn(row.processedAt, ctx.reportTz),
      chargeType: row.chargeType,
      status: row.status,
      currency: row.currency,
      subtotalPrice: row.subtotalPrice,
      totalDiscounts: row.totalDiscounts,
      totalTax: row.totalTax,
      shipping: row.shipping,
      totalRefunds: row.totalRefunds,
      totalPrice: row.totalPrice,
      subscriptionLines: row.subscriptionLines,
      onetimeLines: row.onetimeLines,
      sourceTz: row.storeTimeZone,
      reportTz: ctx.reportTz,
      runId: ctx.runId,
    },
  ],
});

export const rechargeSnapshot = defineWhMapping({
  provider: "recharge",
  stream: "subscription_snapshot",
  table: subscriptionSnapshot,
  payload: subscriptionSnapshotRow,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      productId: row.productId,
      intervalUnit: row.intervalUnit,
      intervalFrequency: row.intervalFrequency,
      currency: row.currency,
      activeSubscriptions: row.activeSubscriptions,
      activeQuantity: row.activeQuantity,
      activePrice: row.activePrice,
      sourceTz: row.storeTimeZone,
      runId: ctx.runId,
    },
  ],
});
