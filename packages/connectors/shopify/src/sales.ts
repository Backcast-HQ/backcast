// Shopify's sales model, read the way its own sales reports read it. An order's money is a list of
// sales agreements (the order, each edit, each return), each with a time and its sales: a product
// line, shipping, a fee, each with its amount, discount and tax. A return is a negative sale on
// the day it happened, never a change to the original order. Every sale is landed as Shopify
// reports it; the semantic layer composes gross sales, returns and net sales from them.

import { addDays, dayIn, decimalString, PermanentError } from "@backcast/connectors-sdk";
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
 * Orders per page, with the nested agreements and sales. At 40, a page of 10 orders asked for 166
 * of the 1,000 cost points one query may ask for, against a live shop on this API version. Each
 * product sale now also reads its line item and product (ADR 0034), so the page is 25 until
 * `requestedQueryCost` is checked against a live shop again. Shopify's documented worst case
 * multiplies the nested `first`s and would be far over; its real charge is lower. Re-check it when
 * the fixtures are re-recorded.
 */
const ORDERS_PER_PAGE = 25;
const AGREEMENTS_PER_ORDER = 10;
const SALES_PER_AGREEMENT = 25;
/** Page sizes for reading the rest of an order that didn't fit its page. */
const AGREEMENTS_PAGE = 50;
const SALES_PAGE = 100;

const MONEY = "shopMoney { amount currencyCode }";
/**
 * A product sale's line item (ADR 0034): its title and variant as sold, its vendor and SKU, all
 * under read_orders. The product's id and current type are on Product, which needs read_products:
 * they're read only when the shop granted it. Nothing about who bought it.
 */
const productFields = (withProduct: boolean) =>
  `lineItem { title variantTitle vendor sku${withProduct ? " product { id productType }" : ""} }`;
const saleFields = (withProduct: boolean) => `id actionType lineType quantity
  totalAmount { ${MONEY} }
  totalDiscountAmountBeforeTaxes { ${MONEY} }
  totalTaxAmount { ${MONEY} }
  ... on ProductSale { ${productFields(withProduct)} }`;
const salesConnection = (first: number, withProduct: boolean) =>
  `sales(first: ${first}, after: $salesAfter) { pageInfo { hasNextPage endCursor } nodes { ${saleFields(withProduct)} } }`;
const agreementFields = (sales: number, withProduct: boolean) =>
  `id happenedAt ${salesConnection(sales, withProduct)}`;

/**
 * The orders query, with each order's place and customer where the shop shares them, and with each
 * product's id and type where the shop granted read_products.
 */
export const ordersQuery = (
  access: OrderAccess,
  withProduct = false,
) => `query Orders($q: String!, $after: String, $salesAfter: String) {
  orders(first: ${ORDERS_PER_PAGE}, after: $after, query: $q, sortKey: UPDATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id test ${ATTRIBUTION_FIELDS}${access.place ? ` ${PLACE_FIELDS}` : ""}${access.customer ? ` ${CUSTOMER_FIELDS}` : ""}
      agreements(first: ${AGREEMENTS_PER_ORDER}) {
        pageInfo { hasNextPage endCursor }
        nodes { ${agreementFields(SALES_PER_AGREEMENT, withProduct)} }
      }
    }
  }
}`;

export const orderAgreementsQuery = (
  withProduct: boolean,
) => `query OrderAgreements($id: ID!, $after: String, $salesAfter: String) {
  order(id: $id) {
    id test
    agreements(first: ${AGREEMENTS_PAGE}, after: $after) {
      pageInfo { hasNextPage endCursor }
      edges { cursor node { ${agreementFields(SALES_PAGE, withProduct)} } }
    }
  }
}`;

/**
 * The next sales of one agreement. Agreements aren't all reachable by `node(id:)`, so the
 * agreement is found again as the one after `$after` (the cursor before it) on its order.
 */
export const agreementSalesQuery = (
  withProduct: boolean,
) => `query AgreementSales($id: ID!, $after: String, $salesAfter: String) {
  order(id: $id) {
    agreements(first: 1, after: $after) { nodes { ${agreementFields(SALES_PAGE, withProduct)} } }
  }
}`;

/**
 * The orders search that finds every order with a sale in a window, in any shop zone. A sale
 * happens no earlier than its order was created, and every return or edit moves the order's
 * updated_at. So an order with a sale on day D was created by D and updated on or after D. A day
 * of slack each side covers every zone. Searching on created_at alone would miss a return on an
 * older order.
 */
export function ordersSearch(window: { from: string; to: string }): string {
  return (
    `updated_at:>='${addDays(window.from, -1)}T00:00:00Z' ` +
    `AND created_at:<='${addDays(window.to, 1)}T23:59:59Z'`
  );
}

const pageInfo = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() });
const money = z.object({
  shopMoney: z.object({ amount: decimalString, currencyCode: z.string() }),
});
const sale = z.object({
  id: z.string(),
  actionType: z.string(),
  lineType: z.string(),
  quantity: z.int().nullable().optional(),
  totalAmount: money,
  totalDiscountAmountBeforeTaxes: money,
  totalTaxAmount: money,
  /** On a product sale only. */
  lineItem: z
    .object({
      title: z.string().nullable().optional(),
      variantTitle: z.string().nullable().optional(),
      vendor: z.string().nullable().optional(),
      sku: z.string().nullable().optional(),
      product: z
        .object({ id: z.string(), productType: z.string().nullable().optional() })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});
const sales = z.object({ pageInfo, nodes: z.array(sale) });
const agreement = z.object({ id: z.string(), happenedAt: z.string(), sales });
const agreements = z.object({ pageInfo, nodes: z.array(agreement) });
const order = z.object({
  id: z.string(),
  test: z.boolean(),
  agreements,
  ...placeNode,
  ...attributionNode,
  ...customerNode,
});

export const ordersPage = z.object({
  orders: z.object({ pageInfo, nodes: z.array(order) }),
});
export const orderAgreementsPage = z.object({
  order: z
    .object({
      id: z.string(),
      test: z.boolean(),
      agreements: z.object({
        pageInfo,
        edges: z.array(z.object({ cursor: z.string(), node: agreement })),
      }),
    })
    .nullable(),
});
export const agreementSalesPage = z.object({
  order: z.object({ agreements: z.object({ nodes: z.array(agreement) }) }).nullable(),
});

export type OrderNode = z.infer<typeof order>;

/** Text a report shows; empty is null. */
const text = z.string().min(1).max(255).nullable();

export const productRow = {
  /** The product's numeric id, as Shopify's admin shows it; null once the product is deleted. */
  productId: z
    .string()
    .regex(/^[0-9]{1,20}$/)
    .nullable(),
  /** The line item's title as sold, so old sales keep the name they sold under. */
  productTitle: text,
  variantTitle: text,
  vendor: text,
  sku: text,
  /** The product's type now: a line item keeps none of its own. */
  productType: text,
};

export interface Product {
  productId: string | null;
  productTitle: string | null;
  variantTitle: string | null;
  vendor: string | null;
  sku: string | null;
  productType: string | null;
}

const NO_PRODUCT: Product = {
  productId: null,
  productTitle: null,
  variantTitle: null,
  vendor: null,
  sku: null,
  productType: null,
};

function clean(value: string | null | undefined): string | null {
  const v = value?.trim() ?? "";
  return v === "" ? null : v.slice(0, 255);
}

const PRODUCT_GID = /^gid:\/\/shopify\/Product\/([0-9]{1,20})$/;

/** A sale's product, from its line item; all null on a sale that isn't a product. */
export function productOf(item: z.infer<typeof sale>["lineItem"]): Product {
  if (!item) return NO_PRODUCT;
  return {
    productId: PRODUCT_GID.exec(item.product?.id ?? "")?.[1] ?? null,
    productTitle: clean(item.title),
    variantTitle: clean(item.variantTitle),
    vendor: clean(item.vendor),
    sku: clean(item.sku),
    productType: clean(item.product?.productType),
  };
}
export type AgreementNode = z.infer<typeof agreement>;

export const saleRow = z.object({
  date: z.iso.date(),
  saleId: z.string().min(1).max(100),
  orderId: z.string().min(1).max(100),
  happenedAt: z.iso.datetime({ offset: true }),
  actionType: z.string().regex(/^[A-Z][A-Z_]{0,40}$/),
  lineType: z.string().regex(/^[A-Z][A-Z_]{0,40}$/),
  quantity: z.int().nullable(),
  totalAmount: decimalString,
  totalDiscountBeforeTaxes: decimalString,
  totalTax: decimalString,
  test: z.boolean(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  ...placeRow,
  ...attributionRow,
  ...customerRow,
  ...productRow,
});
export type SaleRow = z.infer<typeof saleRow>;

/**
 * Every sale on an order's agreements, as rows dated in the shop's zone. A test order's sales are
 * landed with `test` set, and the warehouse leaves them out, as Shopify's reports do.
 */
export function saleRows(
  o: OrderNode,
  shopTimeZone: string,
  pseudonymize: (value: string) => string,
): SaleRow[] {
  const rows: SaleRow[] = [];
  // Every sale of the order carries its place, so sales split by place without a join.
  const place = placeOf(o);
  // And its attribution (ADR 0034), so sales split by customer type, channel or UTM tag.
  const attribution = attributionOf(o);
  // And its customer's pseudonym, so sales split and count by customer.
  const customerKey = customerKeyOf(o, pseudonymize);
  for (const a of o.agreements.nodes) {
    const happenedAt = new Date(a.happenedAt);
    if (Number.isNaN(happenedAt.getTime())) {
      throw new PermanentError(`Shopify agreement ${a.id} has no usable time`);
    }
    const at = happenedAt.toISOString();
    for (const s of a.sales.nodes) {
      const currency = s.totalAmount.shopMoney.currencyCode;
      rows.push(
        saleRow.parse({
          date: dayIn(at, shopTimeZone),
          saleId: s.id,
          orderId: o.id,
          happenedAt: at,
          actionType: s.actionType,
          lineType: s.lineType,
          quantity: s.quantity ?? null,
          totalAmount: s.totalAmount.shopMoney.amount,
          totalDiscountBeforeTaxes: s.totalDiscountAmountBeforeTaxes.shopMoney.amount,
          totalTax: s.totalTaxAmount.shopMoney.amount,
          test: o.test,
          currency,
          ...place,
          customerKey,
          ...attribution,
          ...productOf(s.lineItem),
        }),
      );
    }
  }
  return rows;
}

/** True when an order's agreements, or any agreement's sales, ran past its page. */
export function isTruncated(o: OrderNode): boolean {
  return (
    o.agreements.pageInfo.hasNextPage ||
    o.agreements.nodes.some((a) => a.sales.pageInfo.hasNextPage)
  );
}
