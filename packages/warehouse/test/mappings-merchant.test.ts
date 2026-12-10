// The Merchant Center mappings: every marketing method lands, conversions stay null where Google
// gives none, the account's zone, and a load of real rows with the catalogue upserted.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  merchantPerformanceDaily,
  merchantProductDaily,
  merchantProducts,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/New_York" };

const total = (over: Record<string, unknown> = {}) => ({
  date: "2026-03-01",
  marketingMethod: "ORGANIC",
  customerCountry: "US",
  clicks: 4,
  impressions: 300,
  conversions: "0.5",
  conversionValue: "12.5",
  currency: "USD",
  currencyKey: "USD",
  ...over,
});

/** The connector's stream keys (packages/connectors/merchant-center), as the raw landing uses them. */
const TOTALS_KEY = ["marketingMethod", "customerCountry", "currencyKey"];
const PRODUCT_KEY = ["marketingMethod", "customerCountry", "offerId", "currencyKey"];
const notReported = {
  conversions: null,
  conversionValue: null,
  currency: null,
  currencyKey: "",
};

const attributes = {
  title: "Blue mug",
  brand: "Example Brand",
  categoryL1: "Home & Garden",
  categoryL2: null,
  categoryL3: null,
  categoryL4: null,
  categoryL5: null,
  productTypeL1: "Mugs",
  productTypeL2: null,
  productTypeL3: null,
  productTypeL4: null,
  productTypeL5: null,
  customLabel0: "summer",
  customLabel1: null,
  customLabel2: null,
  customLabel3: null,
  customLabel4: null,
};

describe("merchant center mappings", () => {
  it("is still one stream per provider and table", () => {
    expect(() => checkWhMappings(mappings.windowMappings)).not.toThrow();
  });

  it("keeps the account's zone, and a Shopping row's conversions as null", () => {
    const [row] = mappings.merchantPerformance.map(
      mappings.merchantPerformanceRow.parse(total({ marketingMethod: "ADS", ...notReported })),
      ctx,
    );
    expect(row).toMatchObject({
      sourceTz: "America/New_York",
      marketingMethod: "ADS",
      conversions: null,
      conversionValue: null,
      currency: null,
      currencyKey: "",
    });
  });

  it("refuses a value with no currency, negatives and a bad country", () => {
    for (const bad of [
      { currency: null },
      { currency: null, currencyKey: "" },
      { currencyKey: "EUR" },
      { conversions: "-1" },
      { conversionValue: "-0.5" },
      { customerCountry: "usa" },
      { marketingMethod: "organic" },
      { clicks: 1.5 },
    ]) {
      expect(
        mappings.merchantPerformanceRow.safeParse(total(bad)).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("merchant center mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };
  const landAndLoad = async (
    stream: string,
    key: string[],
    rows: object[],
    w: { from: string; to: string } = window,
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, w, rows as never);
    const load = mappings.windowLoaderFor("merchant-center", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: w,
      runId: randomUUID(),
      sourceTz: "America/New_York",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_merchant_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: ws,
        id: conn,
        brandId: brand,
        provider: "merchant-center",
        externalAccountId: "1234567",
        name: "alpha",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads the totals of every method, exactly", async () => {
    const rows = [
      total(),
      total({ marketingMethod: "ADS", ...notReported }),
      total({ date: "2026-03-02", customerCountry: "ZZ", conversionValue: "0.000001" }),
      // A free listing's zero Google left out, with no currency to name.
      total({
        date: "2026-03-02",
        conversions: "0",
        conversionValue: "0",
        currency: null,
        currencyKey: "",
      }),
      // The same key in a second currency: a row of its own.
      total({ date: "2026-03-02", conversionValue: "3", currency: "EUR", currencyKey: "EUR" }),
    ];
    expect(await landAndLoad("performance_daily", TOTALS_KEY, rows)).toBe(5);
    const loaded = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select()
        .from(merchantPerformanceDaily)
        .orderBy(asc(merchantPerformanceDaily.date), asc(merchantPerformanceDaily.marketingMethod)),
    );
    expect(
      loaded
        .map((r) => [
          r.date,
          r.marketingMethod,
          r.customerCountry,
          r.currencyKey,
          r.conversionValue,
        ])
        .sort(),
    ).toEqual([
      ["2026-03-01", "ADS", "US", "", null],
      ["2026-03-01", "ORGANIC", "US", "USD", "12.500000"],
      ["2026-03-02", "ORGANIC", "US", "", "0.000000"],
      ["2026-03-02", "ORGANIC", "US", "EUR", "3.000000"],
      ["2026-03-02", "ORGANIC", "ZZ", "USD", "0.000001"],
    ]);
  });

  it("loads the product cut and keeps the catalogue's latest names", async () => {
    const key = PRODUCT_KEY;
    await landAndLoad("product_daily", key, [
      { ...total(), offerId: "sku-1", ...attributes, title: "Blue mug" },
    ]);
    await landAndLoad(
      "product_daily",
      key,
      [{ ...total({ date: "2026-03-05" }), offerId: "sku-1", ...attributes, title: "Navy mug" }],
      { from: "2026-03-05", to: "2026-03-05" },
    );
    // Replaying the older window keeps the newer name.
    await landAndLoad("product_daily", key, [
      { ...total(), offerId: "sku-1", ...attributes, title: "Blue mug" },
    ]);
    const products = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(merchantProducts));
    expect(products).toEqual([
      expect.objectContaining({
        offerId: "sku-1",
        title: "Navy mug",
        categoryL1: "Home & Garden",
        customLabel0: "summer",
      }),
    ]);
    const facts = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(merchantProductDaily));
    expect(facts.map((r) => r.date).sort()).toEqual(["2026-03-01", "2026-03-05"]);
  });
});
