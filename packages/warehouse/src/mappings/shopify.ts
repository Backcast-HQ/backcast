// Shopify streams into wh (ADR 0002). Both restate by order: a return or edit replaces every row of
// the order, whatever day each falls on. Report dates are each instant's day in the brand's
// reporting zone. Field names follow the Admin GraphQL API (Sale, Order) in camelCase.
import { dayIn, decimalString } from "@backcast/connectors-sdk";
import { shopifyOrders, shopifySales } from "@backcast/db";
import { z } from "zod";
import { defineWhGroupMapping } from "../groups.ts";

const currency = z.string().regex(/^[A-Z]{3}$/);
const id = z.string().min(1).max(100);
/** A GraphQL enum value (ORDER, GIFT_CARD), stored lowercased and open: Shopify adds values. */
const enumValue = z.string().regex(/^[A-Z][A-Z_]{0,40}$/);
const instant = z.iso.datetime({ offset: true });

/**
 * The order's place (ADR 0031): its shipping address, else its billing address, never finer than
 * a state or province. Absent on rows landed before the connector read it, and null when Shopify
 * has no address or the app may not read addresses.
 */
const place = {
  /** MailingAddress.countryCodeV2, ISO 3166-1 alpha-2. */
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .default(null),
  /** MailingAddress.provinceCode: "CA", "ON". */
  regionCode: z
    .string()
    .regex(/^[A-Z0-9-]{1,10}$/)
    .nullable()
    .default(null),
  /** MailingAddress.province, Shopify's English name for it: "California". */
  region: z.string().min(1).max(200).nullable().default(null),
};

/** A place's columns, kept only with a country: a region names nothing on its own. */
function placeOf(row: {
  countryCode: string | null;
  regionCode: string | null;
  region: string | null;
}) {
  if (row.countryCode === null) return { countryCode: null, regionCode: null, region: null };
  return { countryCode: row.countryCode, regionCode: row.regionCode, region: row.region };
}

/**
 * sales: every Sale on each order's sales agreements, keyed [saleId], restated by orderId. `date`
 * is the sale's day in the shop's zone; the mapping recomputes it in the brand's.
 */
export const saleLine = z.object({
  date: z.iso.date(),
  saleId: id,
  orderId: id,
  /** The sales agreement's happenedAt: when the sale, return or edit took effect. */
  happenedAt: instant,
  /** SaleActionType: ORDER, RETURN, UPDATE. */
  actionType: enumValue,
  /** SaleLineType: PRODUCT, SHIPPING, TIP, DUTY, FEE, GIFT_CARD, ADDITIONAL_FEE, ADJUSTMENT. */
  lineType: enumValue,
  /** Null where the line has no quantity (shipping, fees); negative on a return. */
  quantity: z.int().nullable(),
  /** totalAmount, totalDiscountAmountBeforeTaxes and totalTaxAmount, in shop money. */
  totalAmount: decimalString,
  totalDiscountBeforeTaxes: decimalString,
  totalTax: decimalString,
  /** The order's Order.test: a test order's sales are never loaded, like the order itself. */
  test: z.boolean(),
  currency,
  ...place,
});

/** orders: one row per order, keyed [orderId], restated by orderId. */
export const orderRow = z.object({
  date: z.iso.date(),
  orderId: id,
  processedAt: instant,
  cancelledAt: instant.nullable(),
  /** Order.sourceName: web, pos, or an app's id. */
  sourceName: z.string().max(200).nullable(),
  /**
   * A keyed SHA-256 of the customer id, computed by the connector with the workspace's key: never
   * the id or any contact detail. Null for guest checkouts.
   */
  customerKey: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  /** Order.test: test orders are never loaded. */
  test: z.boolean(),
  currency,
  ...place,
});

export const shopifySaleLines = defineWhGroupMapping({
  provider: "shopify",
  stream: "sales",
  table: shopifySales,
  group: shopifySales.orderId,
  payload: saleLine,
  map: (row, ctx) => {
    if (row.test) return [];
    return [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        reportDate: dayIn(row.happenedAt, ctx.reportTz),
        saleId: row.saleId,
        orderId: row.orderId,
        happenedAt: new Date(row.happenedAt),
        reportTz: ctx.reportTz,
        currency: row.currency,
        actionType: row.actionType.toLowerCase(),
        lineType: row.lineType.toLowerCase(),
        quantity: row.quantity,
        totalAmount: row.totalAmount,
        totalDiscountBeforeTaxes: row.totalDiscountBeforeTaxes,
        totalTax: row.totalTax,
        ...placeOf(row),
        runId: ctx.runId,
      },
    ];
  },
});

export const shopifyOrderRows = defineWhGroupMapping({
  provider: "shopify",
  stream: "orders",
  table: shopifyOrders,
  group: shopifyOrders.orderId,
  payload: orderRow,
  map: (row, ctx) =>
    row.test
      ? []
      : [
          {
            workspaceId: ctx.workspaceId,
            connectionId: ctx.connectionId,
            reportDate: dayIn(row.processedAt, ctx.reportTz),
            orderId: row.orderId,
            processedAt: new Date(row.processedAt),
            reportTz: ctx.reportTz,
            currency: row.currency,
            cancelledAt: row.cancelledAt === null ? null : new Date(row.cancelledAt),
            sourceName: row.sourceName,
            customerKey: row.customerKey,
            ...placeOf(row),
            runId: ctx.runId,
          },
        ],
});
