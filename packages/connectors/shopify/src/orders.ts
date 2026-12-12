// Shopify orders, one row per order: when it was placed, whether it was canceled, and where it came
// from. Orders count orders and feed AOV; money stays on the sales stream.

import { dayIn, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  ATTRIBUTION_FIELDS,
  attributionNode,
  attributionOf,
  attributionRow,
} from "./attribution.ts";
import {
  CUSTOMER_FIELDS,
  customerKeyOf,
  customerNode,
  customerRow,
  type OrderAccess,
} from "./customer.ts";
import { PLACE_FIELDS, placeNode, placeOf, placeRow } from "./place.ts";

/**
 * Order fields only, no nested connections, so a page is cheap. This is a second pass over the
 * orders the sales stream also reads, and keeps each stream's restatement and failures its own.
 * Each order asks for up to eight small objects (two addresses, the customer, the app, the journey,
 * its last visit and UTM tags; ADR 0034), so 100 orders stay under the 1,000 points one query may
 * ask for.
 */
const ORDERS_PER_PAGE = 100;

/** The orders query, with each order's place and customer where the shop shares them. */
export const orderRowsQuery = (
  access: OrderAccess,
) => `query OrderRows($q: String!, $after: String) {
  orders(first: ${ORDERS_PER_PAGE}, after: $after, query: $q, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes { id test processedAt cancelledAt sourceName currencyCode ${ATTRIBUTION_FIELDS}${access.place ? ` ${PLACE_FIELDS}` : ""}${access.customer ? ` ${CUSTOMER_FIELDS}` : ""} }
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
  ...attributionNode,
  ...customerNode,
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
  ...customerRow,
  test: z.boolean(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  ...placeRow,
  ...attributionRow,
});
export type OrderRow = z.infer<typeof orderRow>;

function iso(value: string, what: string): string {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw new PermanentError(`Shopify ${what} has no usable time`);
  return at.toISOString();
}

/** One order as a row dated on the day it was placed in the shop's zone. */
export function orderRowOf(
  o: z.infer<typeof orderNode>,
  shopTimeZone: string,
  pseudonymize: (value: string) => string,
): OrderRow {
  const processedAt = iso(o.processedAt, `order ${o.id}`);
  // An order Shopify describes in a way we can't land fails the run, named, rather than being
  // dropped: a missing order would read as one fewer order.
  const row = orderRow.safeParse({
    date: dayIn(processedAt, shopTimeZone),
    orderId: o.id,
    processedAt,
    cancelledAt: o.cancelledAt === null ? null : iso(o.cancelledAt, `order ${o.id} cancellation`),
    sourceName: o.sourceName?.slice(0, 200) ?? null,
    customerKey: customerKeyOf(o, pseudonymize),
    test: o.test,
    currency: o.currencyCode,
    ...placeOf(o),
    ...attributionOf(o),
  });
  if (!row.success) {
    const fields = [...new Set(row.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new PermanentError(`Shopify order ${o.id} has fields we can't read: ${fields}`);
  }
  return row.data;
}
