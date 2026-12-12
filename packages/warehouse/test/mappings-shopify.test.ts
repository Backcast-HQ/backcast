// The Shopify mappings: sale lines and orders by order, dated in the brand's zone, test orders
// dropped, and a load of real rows through the group load.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  eraseShopifyCustomer,
  rawRecords,
  shopifyCustomerOrders,
  shopifyOrders,
  shopifySales,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ctx = {
  workspaceId: "ws",
  connectionId: "conn",
  runId: "run",
  sourceTz: "America/New_York",
  reportTz: "America/Chicago",
};
const KEY = "a".repeat(64);

const line = (over: object = {}) => ({
  date: "2026-03-01",
  saleId: "gid://shopify/Sale/1",
  orderId: "gid://shopify/Order/1",
  // 00:30 on 1 March in New York is still 28 February in Chicago.
  happenedAt: "2026-03-01T05:30:00Z",
  actionType: "ORDER",
  lineType: "PRODUCT",
  quantity: 1,
  totalAmount: "21.20",
  totalDiscountBeforeTaxes: "0.00",
  totalTax: "1.20",
  test: false,
  currency: "USD",
  ...over,
});
const order = (over: object = {}) => ({
  date: "2026-03-01",
  orderId: "gid://shopify/Order/1",
  processedAt: "2026-03-01T05:30:00Z",
  cancelledAt: null,
  sourceName: "web",
  customerKey: KEY,
  test: false,
  currency: "USD",
  ...over,
});

describe("shopify mappings", () => {
  it("is one stream per provider and table across window and group mappings", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("dates sale lines and orders in the brand's zone, and lowercases Shopify's enums", () => {
    const [sale] = mappings.shopifySaleLines.map(
      mappings.saleLine.parse(line({ lineType: "GIFT_CARD" })),
      ctx,
    );
    expect(sale).toMatchObject({
      reportDate: "2026-02-28",
      reportTz: "America/Chicago",
      actionType: "order",
      lineType: "gift_card",
    });
    const [row] = mappings.shopifyOrderRows.map(mappings.orderRow.parse(order()), ctx);
    expect(row?.reportDate).toBe("2026-02-28");
  });

  it("never loads a test order or its sales", () => {
    expect(
      mappings.shopifySaleLines.map(mappings.saleLine.parse(line({ test: true })), ctx),
    ).toEqual([]);
    expect(
      mappings.shopifyOrderRows.map(mappings.orderRow.parse(order({ test: true })), ctx),
    ).toEqual([]);
  });

  it("refuses a raw customer id or a time with no offset", () => {
    expect(mappings.orderRow.safeParse(order({ customerKey: "7421339" })).success).toBe(false);
    expect(mappings.orderRow.safeParse(order({ processedAt: "2026-03-01T05:30:00" })).success).toBe(
      false,
    );
    expect(mappings.saleLine.safeParse(line({ actionType: "order" })).success).toBe(false);
    expect(mappings.saleLine.safeParse(line({ customerKey: "7421339" })).success).toBe(false);
  });

  it("keeps a sale's customer key, and loads lines landed before keys as none", () => {
    const key = "a".repeat(64);
    const [keyed] = mappings.shopifySaleLines.map(
      mappings.saleLine.parse(line({ customerKey: key })),
      ctx,
    );
    expect(keyed?.customerKey).toBe(key);
    const [old] = mappings.shopifySaleLines.map(mappings.saleLine.parse(line()), ctx);
    expect(old?.customerKey).toBeNull();
  });

  it("keeps a product line's product, and loads lines landed before products as none", () => {
    const product = {
      productId: "8000000001",
      productTitle: "Trail Runner",
      variantTitle: "Blue / 9",
      vendor: "Northpeak",
      sku: "TR-BLU-9",
      productType: "Shoes",
    };
    expect(
      mappings.shopifySaleLines.map(mappings.saleLine.parse(line(product)), ctx)[0],
    ).toMatchObject(product);
    expect(mappings.shopifySaleLines.map(mappings.saleLine.parse(line()), ctx)[0]).toMatchObject({
      productId: null,
      productTitle: null,
      variantTitle: null,
      vendor: null,
      sku: null,
      productType: null,
    });
    // A product id is Shopify's number, never a gid or anything else; titles are never empty.
    expect(
      mappings.saleLine.safeParse(line({ productId: "gid://shopify/Product/1" })).success,
    ).toBe(false);
    expect(mappings.saleLine.safeParse(line({ productTitle: "" })).success).toBe(false);
  });

  it("keeps an order's attribution on the order and each of its sales, the type from the index", () => {
    const visit = {
      customerOrderIndex: 2,
      // The connector's type is recomputed from the index, so the two always agree.
      customerType: "new",
      salesChannel: "Online Store",
      discountCode: "WELCOME10",
      landingPath: "/products/mug",
      referringHost: "www.google.com",
      visitSource: "google",
      utmSource: "google",
      utmMedium: "cpc",
      utmCampaign: "Fall",
      utmContent: null,
      utmTerm: null,
    };
    const want = { ...visit, customerType: "returning" };
    expect(
      mappings.shopifySaleLines.map(mappings.saleLine.parse(line(visit)), ctx)[0],
    ).toMatchObject(want);
    expect(
      mappings.shopifyOrderRows.map(mappings.orderRow.parse(order(visit)), ctx)[0],
    ).toMatchObject(want);
    // Rows landed before attribution was read have none.
    expect(mappings.shopifyOrderRows.map(mappings.orderRow.parse(order()), ctx)[0]).toMatchObject({
      customerOrderIndex: null,
      customerType: null,
      salesChannel: null,
      utmSource: null,
    });
    expect(mappings.orderRow.safeParse(order({ customerOrderIndex: 0 })).success).toBe(false);
    expect(mappings.orderRow.safeParse(order({ landingPath: "" })).success).toBe(false);
  });

  it("keeps an order's country and state on the order and each of its sales", () => {
    const place = { countryCode: "US", regionCode: "CA", region: "California" };
    expect(
      mappings.shopifySaleLines.map(mappings.saleLine.parse(line(place)), ctx)[0],
    ).toMatchObject(place);
    expect(
      mappings.shopifyOrderRows.map(mappings.orderRow.parse(order(place)), ctx)[0],
    ).toMatchObject(place);
  });

  it("loads rows landed before places were read, and a region without a country, as no place", () => {
    const none = { countryCode: null, regionCode: null, region: null };
    expect(mappings.shopifyOrderRows.map(mappings.orderRow.parse(order()), ctx)[0]).toMatchObject(
      none,
    );
    const orphan = order({ countryCode: null, regionCode: "CA", region: "California" });
    expect(mappings.shopifyOrderRows.map(mappings.orderRow.parse(orphan), ctx)[0]).toMatchObject(
      none,
    );
    expect(mappings.orderRow.safeParse(order({ countryCode: "usa" })).success).toBe(false);
  });
});

describe.runIf(adminUrl)("shopify mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  const other = randomUUID();
  const otherConn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const landAndLoad = async (
    stream: "sales" | "orders",
    key: string,
    rows: { orderId: string }[],
    target = { ws, conn },
  ) => {
    const groups = await land(stream, key, rows, target);
    const load = mappings.groupLoaderFor("shopify", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: target.ws,
      connectionId: target.conn,
      stream,
      groups,
      runId: randomUUID(),
      sourceTz: "America/New_York",
      reportTz: "America/New_York",
    });
  };
  /** Lands raw only, as a sync does before its warehouse load. */
  const land = async (
    stream: "sales" | "orders",
    key: string,
    rows: { orderId: string }[],
    target = { ws, conn },
  ) => {
    const groups = [...new Set(rows.map((r) => r.orderId))];
    await rawDestination({
      db: c,
      workspaceId: target.ws,
      runId: randomUUID(),
      streams: [{ name: stream, key: [key], restateBy: "orderId" }],
    }).replaceGroups(target.conn, stream, "orderId", groups, rows as never);
    return groups;
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_shopify_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [id, slug, connection] of [
      [ws, "alpha", conn],
      [other, "bravo", otherConn],
    ] as const) {
      const brandId = randomUUID();
      await c.tenant.withWorkspace(id, async (tx) => {
        await tx.insert(workspaces).values({ id, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: id,
          id: brandId,
          name: slug,
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: id,
          id: connection,
          brandId,
          provider: "shopify",
          externalAccountId: `${slug}.myshopify.com`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads an order's lines, then replaces the order when a return lands months later", async () => {
    const product = { productId: "8000000001", productTitle: "Trail Runner", sku: "TR-1" };
    const sold = [
      line(product),
      line({
        saleId: "gid://shopify/Sale/2",
        lineType: "SHIPPING",
        quantity: null,
        totalAmount: "5.95",
        totalTax: "0.00",
      }),
    ];
    expect(await landAndLoad("sales", "saleId", sold)).toBe(2);
    const returned = [
      ...sold,
      line({
        date: "2026-06-10",
        saleId: "gid://shopify/Sale/3",
        happenedAt: "2026-06-10T15:00:00Z",
        actionType: "RETURN",
        ...product,
        quantity: -1,
        totalAmount: "-21.20",
        totalTax: "-1.20",
      }),
    ];
    expect(await landAndLoad("sales", "saleId", returned)).toBe(3);
    const rows = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          date: shopifySales.reportDate,
          action: shopifySales.actionType,
          line: shopifySales.lineType,
          amount: shopifySales.totalAmount,
          title: shopifySales.productTitle,
          sku: shopifySales.sku,
        })
        .from(shopifySales)
        .orderBy(asc(shopifySales.reportDate), asc(shopifySales.saleId)),
    );
    const trail = { title: "Trail Runner", sku: "TR-1" };
    expect(rows).toEqual([
      { date: "2026-03-01", action: "order", line: "product", amount: "21.200000", ...trail },
      {
        date: "2026-03-01",
        action: "order",
        line: "shipping",
        amount: "5.950000",
        title: null,
        sku: null,
      },
      { date: "2026-06-10", action: "return", line: "product", amount: "-21.200000", ...trail },
    ]);
  });

  it("loads orders with their hashed customer, and skips test orders", async () => {
    const rows = [
      order(),
      order({ orderId: "gid://shopify/Order/2", customerKey: null }),
      order({ orderId: "gid://shopify/Order/3", test: true }),
    ];
    expect(await landAndLoad("orders", "orderId", rows)).toBe(2);
    const stored = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({ id: shopifyOrders.orderId, key: shopifyOrders.customerKey })
        .from(shopifyOrders)
        .orderBy(asc(shopifyOrders.orderId)),
    );
    expect(stored).toEqual([
      { id: "gid://shopify/Order/1", key: KEY },
      { id: "gid://shopify/Order/2", key: null },
    ]);
    const test = await c.tenant.withWorkspace(ws, (tx) =>
      tx.select().from(shopifyOrders).where(eq(shopifyOrders.orderId, "gid://shopify/Order/3")),
    );
    expect(test).toEqual([]);
  });

  it("erases a customer by pseudonym in raw and wh, lands them as nobody after, in one workspace only", async () => {
    const gone = "e".repeat(64);
    const kept = "f".repeat(64);
    const id = (n: number) => `gid://shopify/Order/9${n}`;
    const theirs = { orderId: id(1), customerKey: gone };
    await landAndLoad("orders", "orderId", [
      order(theirs),
      order({ orderId: id(2), customerKey: kept }),
    ]);
    await landAndLoad("sales", "saleId", [line({ ...theirs, saleId: "gid://shopify/Sale/91" })]);
    // The same pseudonym in another workspace is another workspace's person: untouched.
    await landAndLoad("orders", "orderId", [order(theirs)], { ws: other, conn: otherConn });
    // Landed in raw with no warehouse row yet (mid-sync, or its load failed): erased all the same.
    await land("orders", "orderId", [order({ orderId: id(3), customerKey: gone })]);

    const erased = await c.tenant.withWorkspace(ws, (tx) => eraseShopifyCustomer(tx, gone));
    expect(erased).toEqual({ orders: 1, sales: 1, raw: 3 });
    const keysIn = (workspace: string) =>
      c.tenant.withWorkspace(workspace, async (tx) => ({
        orders: (
          await tx
            .select({ key: shopifyOrders.customerKey })
            .from(shopifyOrders)
            .where(inArray(shopifyOrders.orderId, [id(1), id(2)]))
            .orderBy(asc(shopifyOrders.orderId))
        ).map((r) => r.key),
        sales: (
          await tx
            .select({ key: shopifySales.customerKey })
            .from(shopifySales)
            .where(eq(shopifySales.orderId, id(1)))
        ).map((r) => r.key),
        raw: (
          await tx
            .select({ payload: rawRecords.payload })
            .from(rawRecords)
            .where(inArray(rawRecords.groupKey, [id(1), id(3)]))
        ).map((r) => r.payload.customerKey),
        orderCount: await shopifyCustomerOrders(tx, gone),
      }));
    expect(await keysIn(ws)).toEqual({
      orders: [null, kept],
      sales: [null],
      raw: [null, null, null],
      orderCount: 0,
    });
    expect(await keysIn(other)).toEqual({ orders: [gone], sales: [], raw: [gone], orderCount: 1 });
    // Another workspace lands the same pseudonym as its own person: its erasures are its own.
    await landAndLoad("orders", "orderId", [order(theirs)], { ws: other, conn: otherConn });
    expect(await keysIn(other)).toEqual({ orders: [gone], sales: [], raw: [gone], orderCount: 1 });

    // A later read of the same order, a reload say, lands the person as nobody.
    await landAndLoad("orders", "orderId", [order(theirs)]);
    await landAndLoad("sales", "saleId", [line({ ...theirs, saleId: "gid://shopify/Sale/91" })]);
    expect(await keysIn(ws)).toMatchObject({
      orders: [null, kept],
      sales: [null],
      raw: [null, null, null],
    });
    // A warehouse load that read raw before the erasure committed still loads them as nobody.
    await c.tenant.withWorkspace(ws, (tx) =>
      tx.execute(
        sql`update raw.records set payload = payload || jsonb_build_object('customerKey', ${gone}::text)
             where group_key = ${id(3)}`,
      ),
    );
    const loadOrders = mappings.groupLoaderFor("shopify", "orders");
    await loadOrders?.({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: "orders",
      groups: [id(3)],
      runId: randomUUID(),
      sourceTz: "America/New_York",
      reportTz: "America/New_York",
    });
    const late = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({ key: shopifyOrders.customerKey })
        .from(shopifyOrders)
        .where(eq(shopifyOrders.orderId, id(3))),
    );
    expect(late).toEqual([{ key: null }]);
    // Erasing twice is the same erasure; and only a pseudonym can be erased.
    await c.tenant.withWorkspace(ws, (tx) => eraseShopifyCustomer(tx, gone));
    await expect(
      c.tenant.withWorkspace(ws, (tx) => eraseShopifyCustomer(tx, "gid://shopify/Customer/1")),
    ).rejects.toThrow(/not a pseudonym/);
    // Out of the next test's totals.
    for (const workspace of [ws, other]) {
      await c.tenant.withWorkspace(workspace, async (tx) => {
        await tx.delete(shopifySales).where(eq(shopifySales.orderId, id(1)));
        await tx.delete(shopifyOrders).where(inArray(shopifyOrders.orderId, [id(1), id(2), id(3)]));
        await tx.delete(rawRecords).where(inArray(rawRecords.groupKey, [id(1), id(2), id(3)]));
      });
    }
  });

  it("keeps each workspace's orders and sales to itself, with the same order ids", async () => {
    const bravo = { ws: other, conn: otherConn };
    await landAndLoad("sales", "saleId", [line({ totalAmount: "99.00" })], bravo);
    await landAndLoad("orders", "orderId", [order()], bravo);
    const sales = (id: string) =>
      c.tenant.withWorkspace(id, (tx) =>
        tx
          .select({ amount: shopifySales.totalAmount })
          .from(shopifySales)
          .orderBy(asc(shopifySales.reportDate), asc(shopifySales.saleId)),
      );
    expect(await sales(other)).toEqual([{ amount: "99.000000" }]);
    // Alpha's lines for the same order id are untouched.
    expect((await sales(ws)).map((r) => r.amount)).toEqual(["21.200000", "5.950000", "-21.200000"]);
    const orders = (id: string) =>
      c.tenant.withWorkspace(id, (tx) => tx.select().from(shopifyOrders));
    expect(await orders(other)).toHaveLength(1);
    expect(await orders(ws)).toHaveLength(2);
  });
});
