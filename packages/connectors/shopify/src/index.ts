// The Shopify connector: every sale on the shop's orders, as Shopify's sales reports count them,
// timed exactly and restated by order. Reads the Admin GraphQL API.

import {
  addDays,
  type AccountInfo,
  defineConnector,
  defineStream,
  PermanentError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  API_VERSION,
  type CallContext,
  type Config,
  configSchema,
  type Credentials,
  credentialsSchema,
  graphql,
  refreshToken,
  ShopifyAccessDeniedError,
} from "./client.ts";
import {
  agreementSalesQuery,
  type AgreementNode,
  agreementSalesPage,
  isTruncated,
  orderAgreementsQuery,
  orderAgreementsPage,
  type OrderNode,
  ordersPage,
  ordersQuery,
  ordersSearch,
  saleRow,
  type SaleRow,
  saleRows,
} from "./sales.ts";
import type { OrderAccess } from "./customer.ts";
import { orderRow, type OrderRow, orderRowOf, orderRowsPage, orderRowsQuery } from "./orders.ts";

export {
  expiringToken,
  ShopifyClientCredentialsError,
  shopifyHttpError,
  ShopifyGrantGoneError,
} from "./client.ts";
export { orderRowOf } from "./orders.ts";
export { isTruncated, ordersSearch, saleRows } from "./sales.ts";
export type { Config, Credentials, OrderRow, SaleRow };
export { configSchema };

const SHOP_QUERY = "query Shop { shop { name ianaTimezone currencyCode myshopifyDomain } }";
const SCOPES_QUERY = "query Scopes { currentAppInstallation { accessScopes { handle } } }";

const shopInfo = z.object({
  shop: z.object({
    name: z.string(),
    ianaTimezone: z.string(),
    currencyCode: z.string(),
    myshopifyDomain: z.string(),
  }),
});
const scopes = z.object({
  currentAppInstallation: z.object({
    accessScopes: z.array(z.object({ handle: z.string() })),
  }),
});

/** Without read_all_orders, Shopify quietly returns only the last 60 days of orders. */
const RECENT_ORDER_DAYS = 60;

async function describeShop(ctx: CallContext, shop: string): Promise<AccountInfo> {
  const { shop: s } = shopInfo.parse(await graphql(ctx, shop, API_VERSION, SHOP_QUERY));
  return { id: shop, name: s.name || shop, timeZone: s.ianaTimezone, currency: s.currencyCode };
}

async function accessScopes(ctx: CallContext, shop: string): Promise<Set<string>> {
  const body = scopes.parse(await graphql(ctx, shop, API_VERSION, SCOPES_QUERY));
  return new Set(body.currentAppInstallation.accessScopes.map((s) => s.handle));
}

function shopOf(config: Config, credentials: Credentials): string {
  if (config.shop !== credentials.shop) {
    throw new PermanentError(`This login's token is for ${credentials.shop}, not ${config.shop}`);
  }
  return config.shop;
}

/** The rest of an order whose agreements or sales ran past their page. */
async function completeOrder(
  ctx: CallContext,
  shop: string,
  o: OrderNode,
  withProduct: boolean,
): Promise<OrderNode> {
  const nodes: AgreementNode[] = [];
  let after: string | null = null;
  do {
    const page = orderAgreementsPage.parse(
      await graphql(ctx, shop, API_VERSION, orderAgreementsQuery(withProduct), {
        id: o.id,
        after,
      }),
    );
    if (page.order === null) throw new TransientError(`Shopify order ${o.id} vanished mid-read`);
    // Each agreement is found again later by the cursor before it: the page's own `after` for
    // the first, the previous edge's cursor for the rest.
    let before = after;
    for (const edge of page.order.agreements.edges) {
      nodes.push(await completeAgreement(ctx, shop, o.id, before, edge.node, withProduct));
      before = edge.cursor;
    }
    const info = page.order.agreements.pageInfo;
    after = info.hasNextPage ? info.endCursor : null;
  } while (after);
  return { ...o, agreements: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } };
}

async function completeAgreement(
  ctx: CallContext,
  shop: string,
  orderId: string,
  before: string | null,
  a: AgreementNode,
  withProduct: boolean,
): Promise<AgreementNode> {
  const sales = [...a.sales.nodes];
  let info = a.sales.pageInfo;
  while (info.hasNextPage) {
    const page = agreementSalesPage.parse(
      await graphql(ctx, shop, API_VERSION, agreementSalesQuery(withProduct), {
        id: orderId,
        after: before,
        salesAfter: info.endCursor,
      }),
    );
    const again = page.order?.agreements.nodes[0];
    if (again?.id !== a.id) {
      throw new TransientError(`Shopify agreement ${a.id} moved or vanished mid-read`);
    }
    sales.push(...again.sales.nodes);
    info = again.sales.pageInfo;
  }
  return { ...a, sales: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: sales } };
}

/**
 * Before a backfill reads past 60 days: without read_all_orders Shopify would answer with no older
 * orders at all, which would read as no sales and no orders.
 */
async function needAllOrders(ctx: CallContext, shop: string, from: string, mode: string) {
  const today = new Date().toISOString().slice(0, 10);
  if (mode === "backfill" && from < addDays(today, -RECENT_ORDER_DAYS)) {
    const granted = await accessScopes(ctx, shop);
    if (!granted.has("read_all_orders")) {
      throw new ReauthRequiredError(
        "Loading orders older than 60 days needs the read_all_orders scope",
      );
    }
  }
}

/**
 * One page of orders, with each order's place (ADR 0031) while the shop shares addresses. Address
 * fields are protected customer data: a shop that hasn't granted the app access to them refuses the
 * query, and the rest of the run reads orders without a place, so orders and sales still load and
 * only the map stays empty. A refusal that isn't about addresses fails the same way without them.
 */
async function orderPage(
  ctx: CallContext & { log: (message: string, fields?: Record<string, unknown>) => void },
  shop: string,
  query: (access: OrderAccess) => string,
  variables: Record<string, unknown>,
  access: OrderAccess,
): Promise<unknown> {
  for (;;) {
    try {
      return await graphql(ctx, shop, API_VERSION, query(access), variables);
    } catch (error) {
      // Only a refusal of what the query asks for: a token Shopify refuses outright fails the run.
      if (!(error instanceof ShopifyAccessDeniedError)) throw error;
      // Addresses are level 2, which includes level 1: drop the place first, then the customer.
      if (access.place) {
        access.place = false;
        ctx.log("shopify refused order addresses; loading orders without a place", {
          reason: error.message,
        });
      } else if (access.customer) {
        access.customer = false;
        ctx.log("shopify refused order customers; loading orders without a customer key", {
          reason: error.message,
        });
      } else {
        throw error;
      }
    }
  }
}

/**
 * What the first orders query of a run asks for: the place, and the customer where the shop granted
 * read_customers, which Backcast doesn't require (ADR 0034).
 */
function orderAccess(granted: ReadonlySet<string>): OrderAccess {
  return { place: true, customer: granted.has("read_customers") || granted.has("write_customers") };
}

export const connector = defineConnector<Config, Credentials>({
  id: "shopify",
  name: "Shopify",
  sdkVersion: 1,
  api: {
    version: API_VERSION,
    // Shopify supports each quarterly version for at least twelve months.
    sunsetsOn: "2027-10-01",
    docsUrl: "https://shopify.dev/docs/api/usage/versioning",
  },
  configSchema,
  credentialsSchema,
  // GraphQL cost is budgeted per app and shop: every connection to the shop shares it.
  rateLimit: { concurrency: 1, sharedBy: "account" },

  refresh: (ctx) => refreshToken(ctx),
  // Access tokens last an hour, and nothing refreshes them partway through a run: start every run
  // with at least 50 minutes left. The worker cuts each sync job off at 25 minutes
  // (DEFAULT_TIMEOUT_MS), so no run outlives its token and reads as a dead login. A refresh costs
  // one request.
  refreshMarginSeconds: 3000,

  // A shop token reaches exactly one shop.
  async listAccounts(ctx) {
    return [await describeShop(ctx, ctx.credentials.shop)];
  },

  describeAccount: (ctx) => describeShop(ctx, shopOf(ctx.config, ctx.credentials)),

  async check(ctx) {
    try {
      const shop = shopOf(ctx.config, ctx.credentials);
      const granted = await accessScopes(ctx, shop);
      // read_all_orders as well: without it Shopify silently drops orders over 60 days old, so a
      // return today on an older order would never be read and net sales would stay too high.
      const missing = ["read_orders", "read_all_orders"].filter((s) => !granted.has(s));
      if (missing.length > 0) {
        return { ok: false, reason: `The Shopify token needs the ${missing.join(" and ")} scope` };
      }
      return { ok: true };
    } catch (error) {
      if (error instanceof PermanentError) return { ok: false, reason: error.message };
      throw error;
    }
  },

  streams: [
    defineStream<Config, Credentials, SaleRow>({
      name: "sales",
      grain: "record",
      timeZone: "account",
      timestampColumn: "happenedAt",
      restateBy: "orderId",
      // The repo's normal two-month window. Only orders updated inside it are re-read, so a long
      // window costs little.
      restatementWindowDays: 60,
      rowSchema: saleRow,
      key: ["saleId"],
      measures: ["quantity", "totalAmount", "totalDiscountBeforeTaxes", "totalTax"],
      async read(ctx, { window, mode }) {
        const shop = shopOf(ctx.config, ctx.credentials);
        await needAllOrders(ctx, shop, window.from, mode);
        // An order updated mid-read can appear on two pages; the later copy wins.
        const byOrder = new Map<string, SaleRow[]>();
        const q = ordersSearch(window);
        // A product's id and type need read_products, which Backcast doesn't require (ADR 0034):
        // without it, product lines still keep their title, variant, vendor and SKU.
        const granted = await accessScopes(ctx, shop);
        const access = orderAccess(granted);
        const withProduct = granted.has("read_products") || granted.has("write_products");
        const query = (a: OrderAccess) => ordersQuery(a, withProduct);
        let after: string | null = null;
        do {
          const page = ordersPage.parse(await orderPage(ctx, shop, query, { q, after }, access));
          for (const o of page.orders.nodes) {
            const full = isTruncated(o) ? await completeOrder(ctx, shop, o, withProduct) : o;
            byOrder.set(o.id, saleRows(full, ctx.accountTimeZone, ctx.pseudonymize));
          }
          const info = page.orders.pageInfo;
          after = info.hasNextPage ? info.endCursor : null;
        } while (after);
        const rows = [...byOrder.values()].flat();
        ctx.log("shopify sales read", { window, orders: byOrder.size, rows: rows.length });
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, Credentials, OrderRow>({
      name: "orders",
      grain: "record",
      timeZone: "account",
      timestampColumn: "processedAt",
      restateBy: "orderId",
      // Found the same way as sales, so a cancellation weeks after the order is read again.
      restatementWindowDays: 60,
      rowSchema: orderRow,
      key: ["orderId"],
      measures: [],
      async read(ctx, { window, mode }) {
        const shop = shopOf(ctx.config, ctx.credentials);
        await needAllOrders(ctx, shop, window.from, mode);
        // An order updated mid-read can appear on two pages; the later copy wins.
        const byOrder = new Map<string, OrderRow>();
        const q = ordersSearch(window);
        const access = orderAccess(await accessScopes(ctx, shop));
        let after: string | null = null;
        do {
          const page = orderRowsPage.parse(
            await orderPage(ctx, shop, orderRowsQuery, { q, after }, access),
          );
          for (const o of page.orders.nodes) {
            byOrder.set(o.id, orderRowOf(o, ctx.accountTimeZone, ctx.pseudonymize));
          }
          const info = page.orders.pageInfo;
          after = info.hasNextPage ? info.endCursor : null;
        } while (after);
        ctx.log("shopify orders read", { window, orders: byOrder.size });
        return { rows: [...byOrder.values()], cursor: null };
      },
    }),
  ],
});
