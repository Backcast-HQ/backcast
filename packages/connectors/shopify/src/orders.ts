// Shopify orders, one row per order: when it was placed, whether it was canceled, and where it came
// from. Orders count orders and feed AOV; money stays on the sales stream.

import { dayIn, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";
import { PLACE_FIELDS, placeNode, placeOf, placeRow } from "./place.ts";

/**
 * Order fields only, no nested connections, so a page is cheap and can be large. This is a second
 * pass over the orders the sales stream also reads; it costs about a quarter of a sales page per
 * 250 orders, and keeps each stream's restatement and failures its own.
 */
const ORDERS_PER_PAGE = 250;

/** The orders query, with each order's place or, where the shop won't share addresses, without. */
export const orderRowsQuery = (
  withPlace: boolean,
) => `query OrderRows($q: String!, $after: String) {
  orders(first: ${ORDERS_PER_PAGE}, after: $after, query: $q, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes { id test processedAt cancelledAt sourceName currencyCode${withPlace ? ` ${PLACE_FIELDS}` : ""} }
  }
}`;

const orderNode = z.object({
  id: z.string(),
  test: z.boolean(),
  processedAt: z.string(),
  cancelledAt: z.string().nullable(),
  sourceName: z.string().nullable().optional(),
  /** The shop's currency, which every amount on the order is in. */
  currencyCode: z.string(),
  ...placeNode,
});

export const orderRowsPage = z.object({
  orders: z.object({
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
    nodes: z.array(orderNode),
  }),
});

const instant = z.iso.datetime({ offset: true });

export const orderRow = z.object({
  date: z.iso.date(),
  orderId: z.string().min(1).max(100),
  processedAt: instant,
  cancelledAt: instant.nullable(),
  sourceName: z.string().max(200).nullable(),
  /**
   * A keyed hash of the customer, for repeat-customer reporting. Always null for now: the connector
   * has no workspace key to hash with until the SDK gives it one (an open contract change), and it
   * never lands the raw customer id instead.
   */
  customerKey: z.null(),
  test: z.boolean(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  ...placeRow,
});
export type OrderRow = z.infer<typeof orderRow>;

function iso(value: string, what: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw new PermanentError(`Shopify ${what} has no usable time`);
  return at.toISOString();
}

/** One order as a row dated on the day it was placed in the shop's zone. */
export function orderRowOf(o: z.infer<typeof orderNode>, shopTimeZone: string): OrderRow {
  const processedAt = iso(o.processedAt, `order ${o.id}`);
  // An order Shopify describes in a way we can't land fails the run, named, rather than being
  // dropped: a missing order would read as one fewer order.
  const row = orderRow.safeParse({
    date: dayIn(processedAt, shopTimeZone),
    orderId: o.id,
    processedAt,
    cancelledAt: o.cancelledAt === null ? null : iso(o.cancelledAt, `order ${o.id} cancellation`),
    sourceName: o.sourceName?.slice(0, 200) ?? null,
    customerKey: null,
    test: o.test,
    currency: o.currencyCode,
    ...placeOf(o),
  });
  if (!row.success) {
    const fields = [...new Set(row.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new PermanentError(`Shopify order ${o.id} has fields we can't read: ${fields}`);
  }
  return row.data;
}
