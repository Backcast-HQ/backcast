// The Recharge mappings (ADR 0048): subscriptions and charges on the brand's days, replaced whole
// by id, product names that follow a rename, the snapshot on the day read, and nothing loaded
// that the payload doesn't name.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  subscriptionCharges,
  subscriptionProducts,
  subscriptions,
  subscriptionSnapshot,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ctx = {
  workspaceId: "ws",
  connectionId: "conn",
  runId: "run",
  sourceTz: "America/New_York",
  reportTz: "America/New_York",
};

const subscription = (over: Record<string, unknown> = {}) => ({
  date: "2026-12-05",
  subscriptionId: "70002",
  happenedAt: "2026-12-05T20:00:00.000Z",
  createdAt: "2026-09-15T03:00:00.000Z",
  canceledAt: "2026-12-05T20:00:00.000Z",
  status: "cancelled", // us-english-ignore: Recharge's own value
  cancellationReason: "Too much coffee",
  productId: "7001",
  variantId: "8002",
  productTitle: "Demo Coffee",
  variantTitle: "Ground",
  intervalUnit: "week",
  intervalFrequency: 2,
  isPrepaid: false,
  price: "16.5",
  quantity: 1,
  currency: "USD",
  storeTimeZone: "America/Los_Angeles",
  ...over,
});

const charge = (over: Record<string, unknown> = {}) => ({
  date: "2026-11-20",
  chargeId: "50002",
  processedAt: "2026-11-21T02:00:00.000Z",
  chargeType: "checkout",
  status: "partially_refunded",
  currency: "USD",
  subtotalPrice: "57",
  totalDiscounts: "0",
  totalTax: "0",
  shipping: "2.5",
  totalRefunds: "10",
  totalPrice: "59.5",
  subscriptionLines: "45",
  onetimeLines: "12",
  storeTimeZone: "America/Los_Angeles",
  ...over,
});

describe("recharge mappings", () => {
  it("keeps one stream per provider and table, groups included", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("dates a subscription's creation and cancellation on the brand's days", () => {
    const [row] = mappings.rechargeSubscriptions.map(
      mappings.subscriptionRecord.parse(subscription()),
      ctx,
    );
    // 03:00 UTC on the 15th is the evening of the 14th in New York.
    expect(row).toMatchObject({
      reportDate: "2026-09-14",
      canceledReportDate: "2026-12-05",
      sourceTz: "America/Los_Angeles",
      reportTz: "America/New_York",
    });
  });

  it("refuses personal fields it doesn't name only by ignoring them, and bad values outright", () => {
    const parsed = mappings.subscriptionRecord.parse(
      subscription({ customerId: "6200002", email: "demo.person@example.com" }),
    );
    expect(JSON.stringify(mappings.rechargeSubscriptions.map(parsed, ctx))).not.toMatch(
      /6200002|example\.com/,
    );
    for (const over of [
      { status: "paused" },
      { price: "-1" },
      { intervalUnit: "year" },
      { cancellationReason: "" },
      { createdAt: "2026-09-15T03:00:00" },
    ]) {
      expect(
        mappings.subscriptionRecord.safeParse(subscription(over)).success,
        JSON.stringify(over),
      ).toBe(false);
    }
    expect(mappings.chargeRecord.safeParse(charge({ status: "queued" })).success).toBe(false);
  });
});

describe.runIf(adminUrl)("recharge mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const runId = () => randomUUID();

  const landGroups = async (
    stream: "subscriptions" | "charges",
    column: string,
    rows: Record<string, unknown>[],
    reportTz = "America/New_York",
  ) => {
    const groups = [...new Set(rows.map((r) => String(r[column])))];
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: runId(),
      streams: [{ name: stream, key: [column], restateBy: column }],
    }).replaceGroups(conn, stream, column, groups, rows as never);
    const load = mappings.groupLoaderFor("recharge", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      groups,
      runId: runId(),
      sourceTz: reportTz,
      reportTz,
    });
  };

  const read = <T>(fn: Parameters<typeof c.tenant.withWorkspace<T>>[1]) =>
    c.tenant.withWorkspace(ws, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_recharge_mappings");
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
        provider: "recharge",
        externalAccountId: "90001",
        name: "alpha",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("replaces a subscription whole when it changes, and renames its product everywhere", async () => {
    expect(await landGroups("subscriptions", "subscriptionId", [subscription()])).toBe(1);
    // Reactivated: Recharge clears the cancellation, so the old one leaves history.
    await landGroups("subscriptions", "subscriptionId", [
      subscription({
        date: "2026-12-10",
        happenedAt: "2026-12-10T15:00:00.000Z",
        canceledAt: null,
        cancellationReason: null,
        status: "active",
        productTitle: "Demo Coffee Renamed",
      }),
    ]);
    const rows = await read((tx) => tx.select().from(subscriptions));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      subscriptionId: "70002",
      status: "active",
      canceledReportDate: null,
      reportDate: "2026-09-14",
    });
    const names = await read((tx) => tx.select().from(subscriptionProducts));
    expect(names.map((n) => [n.productId, n.variantId, n.title])).toEqual([
      ["7001", "8002", "Demo Coffee Renamed"],
    ]);
  });

  it("keeps a subscription created long before any retention floor: the table is kept whole", async () => {
    await landGroups("subscriptions", "subscriptionId", [
      subscription({
        subscriptionId: "70004",
        date: "2026-12-01",
        happenedAt: "2026-12-01T15:00:00.000Z",
        createdAt: "2016-03-01T15:00:00.000Z",
      }),
    ]);
    const rows = await read((tx) =>
      tx.select().from(subscriptions).orderBy(asc(subscriptions.reportDate)),
    );
    expect(rows[0]).toMatchObject({ subscriptionId: "70004", reportDate: "2016-03-01" });
  });

  it("replaces a charge when a refund lands, on its processed day in the brand's zone", async () => {
    await landGroups("charges", "chargeId", [charge({ totalRefunds: "0", status: "success" })]);
    await landGroups("charges", "chargeId", [charge()]);
    const rows = await read((tx) => tx.select().from(subscriptionCharges));
    expect(rows).toHaveLength(1);
    // 02:00 UTC on the 21st is the evening of the 20th in New York.
    expect(rows[0]).toMatchObject({
      chargeId: "50002",
      reportDate: "2026-11-20",
      status: "partially_refunded",
      totalRefunds: "10.000000",
      subtotalPrice: "57.000000",
      onetimeLines: "12.000000",
    });
  });

  it("lands the snapshot on the day read, and the day's last read replaces it", async () => {
    const window = { from: "2026-12-14", to: "2026-12-14" };
    const land = async (activeSubscriptions: number) => {
      await rawDestination({
        db: c,
        workspaceId: ws,
        runId: runId(),
        streams: [
          {
            name: "subscription_snapshot",
            key: ["productId", "intervalUnit", "intervalFrequency", "currency"],
          },
        ],
      }).replaceWindow(conn, "subscription_snapshot", window, [
        {
          date: "2026-12-14",
          productId: "7001",
          intervalUnit: "month",
          intervalFrequency: 1,
          currency: "USD",
          activeSubscriptions,
          activeQuantity: activeSubscriptions + 1,
          activePrice: "54",
          storeTimeZone: "America/Los_Angeles",
        },
      ] as never);
      const load = mappings.windowLoaderFor("recharge", "subscription_snapshot");
      if (!load) throw new Error("subscription_snapshot");
      return load({
        db: c,
        workspaceId: ws,
        connectionId: conn,
        stream: "subscription_snapshot",
        window,
        runId: runId(),
        sourceTz: "America/New_York",
      });
    };
    await land(2);
    await land(3);
    const rows = await read((tx) => tx.select().from(subscriptionSnapshot));
    expect(rows).toEqual([
      expect.objectContaining({
        date: "2026-12-14",
        activeSubscriptions: 3,
        activeQuantity: 4,
        activePrice: "54.000000",
        sourceTz: "America/Los_Angeles",
      }),
    ]);
  });
});
