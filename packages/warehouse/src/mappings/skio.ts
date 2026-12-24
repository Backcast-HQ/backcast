// Skio streams into wh (ADR 0057): the same subscription tables as Recharge's, as their own source.
// Each subscription line is a subscription record, replaced whole by its id whenever Skio changes
// it, on the brand's reporting days computed here from its instants; the active lines land as a
// snapshot on the day read. Skio writes no charges, and nothing about a customer is in the rows.
import { dayIn } from "@backcast/connectors-sdk";
import { subscriptionProducts, subscriptions, subscriptionSnapshot } from "@backcast/db";
import { z } from "zod";
import { defineWhGroupMapping } from "../groups.ts";
import { defineWhMapping } from "../wh.ts";
import { subscriptionRecord, subscriptionSnapshotRow } from "./recharge.ts";

/**
 * subscriptions: one row per subscription line changed, dated its last change, restated by the
 * line's id. Active (with failed and under review), paused or canceled.
 */
export const skioSubscriptionRecord = subscriptionRecord.extend({
  status: z.enum(["active", "paused", "cancelled"]), // us-english-ignore: the column's own value
});

export const skioSubscriptions = defineWhGroupMapping({
  provider: "skio",
  stream: "subscriptions",
  table: subscriptions,
  group: subscriptions.subscriptionId,
  payload: skioSubscriptionRecord,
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

export const skioSnapshot = defineWhMapping({
  provider: "skio",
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
