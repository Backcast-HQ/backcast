// The Skio mappings (ADR 0057): subscription lines into Recharge's subscription tables as their own
// source, on the brand's days, paused as its own status, replaced whole by line id, and the snapshot
// on the day read. Skio writes no charges.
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

const line = (over: Record<string, unknown> = {}) => ({
  date: "2026-12-05",
  subscriptionId: "310003",
  happenedAt: "2026-12-05T19:31:00.000Z",
  createdAt: "2025-08-15T03:00:00.000Z",
  canceledAt: "2026-12-05T19:30:00.000Z",
  status: "cancelled", // us-english-ignore: the column's own value
  cancellationReason: "I have too much product",
  productId: "2001",
  variantId: "4001",
  productTitle: "Morning Blend Coffee",
  variantTitle: "12 oz",
  intervalUnit: "week",
  intervalFrequency: 2,
  isPrepaid: false,
  price: "24.5",
  quantity: 1,
  currency: "USD",
  storeTimeZone: "America/Chicago",
  ...over,
});

describe("skio mappings", () => {
  it("keeps one stream per provider and table, and writes no charges", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
    const skio = mappings.allMappings.filter((m) => m.provider === "skio");
    expect(skio.map((m) => m.stream).sort()).toEqual(["subscription_snapshot", "subscriptions"]);
    expect(skio.some((m) => m.table === subscriptionCharges)).toBe(false);
  });

  it("dates a line's creation and cancellation on the brand's days", () => {
    const [row] = mappings.skioSubscriptions.map(
      mappings.skioSubscriptionRecord.parse(line()),
      ctx,
    );
    // 03:00 UTC on the 15th is the evening of the 14th in New York.
    expect(row).toMatchObject({
      subscriptionId: "310003",
      reportDate: "2025-08-14",
      canceledReportDate: "2026-12-05",
      status: "cancelled", // us-english-ignore: the column's own value
      sourceTz: "America/Chicago",
      reportTz: "America/New_York",
    });
  });

  it("takes paused, and refuses what Skio never sends", () => {
    expect(mappings.skioSubscriptionRecord.safeParse(line({ status: "paused" })).success).toBe(
      true,
    );
    for (const over of [
      { status: "expired" },
      { status: "PAUSED" },
      { subscriptionId: "0b5a7c1e-2d3f-4a5b-8c9d-1e2f3a4b5c6d" },
      { intervalUnit: "year" },
      { price: "-1" },
      { createdAt: "2026-09-15T03:00:00" },
    ]) {
      expect(
        mappings.skioSubscriptionRecord.safeParse(line(over)).success,
        JSON.stringify(over),
      ).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("skio mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const runId = () => randomUUID();

  const landLines = async (rows: Record<string, unknown>[]) => {
    const groups = [...new Set(rows.map((r) => String(r.subscriptionId)))];
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: runId(),
      streams: [{ name: "subscriptions", key: ["subscriptionId"], restateBy: "subscriptionId" }],
    }).replaceGroups(conn, "subscriptions", "subscriptionId", groups, rows as never);
    const load = mappings.groupLoaderFor("skio", "subscriptions");
    if (!load) throw new Error("subscriptions");
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: "subscriptions",
      groups,
      runId: runId(),
      sourceTz: "America/New_York",
      reportTz: "America/New_York",
    });
  };

  const read = <T>(fn: Parameters<typeof c.tenant.withWorkspace<T>>[1]) =>
    c.tenant.withWorkspace(ws, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_skio_mappings");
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
        provider: "skio",
        externalAccountId: "5a1e0000-0000-4000-8000-000000000001",
        name: "alpha",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lands paused and canceled lines, and replaces a line whole when it changes", async () => {
    const paused = line({
      subscriptionId: "310004",
      date: "2026-11-01",
      happenedAt: "2026-11-01T16:00:00.000Z",
      createdAt: "2026-01-10T12:00:00.000Z",
      canceledAt: null,
      cancellationReason: null,
      status: "paused",
      intervalUnit: "month",
      intervalFrequency: 12,
      isPrepaid: true,
      productId: "2004",
      variantId: "4004",
      productTitle: "Coffee Club",
      variantTitle: "Annual box",
    });
    expect(await landLines([line(), paused])).toBe(2);
    // Resumed: the paused line is replaced, not added to.
    await landLines([{ ...paused, status: "active", happenedAt: "2026-12-01T16:00:00.000Z" }]);
    const rows = await read((tx) =>
      tx.select().from(subscriptions).orderBy(asc(subscriptions.subscriptionId)),
    );
    expect(rows.map((r) => [r.subscriptionId, r.status, r.canceledReportDate])).toEqual([
      ["310003", "cancelled", "2026-12-05"], // us-english-ignore: the column's own value
      ["310004", "active", null],
    ]);
    expect(rows[1]).toMatchObject({
      intervalUnit: "month",
      intervalFrequency: 12,
      price: "24.500000",
    });
    const names = await read((tx) =>
      tx.select().from(subscriptionProducts).orderBy(asc(subscriptionProducts.productId)),
    );
    expect(names.map((n) => [n.productId, n.variantId, n.title])).toEqual([
      ["2001", "4001", "Morning Blend Coffee"],
      ["2004", "4004", "Coffee Club"],
    ]);
  });

  it("lands the snapshot on the day read", async () => {
    const window = { from: "2026-12-20", to: "2026-12-20" };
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
        date: "2026-12-20",
        productId: "2001",
        intervalUnit: "month",
        intervalFrequency: 1,
        currency: "USD",
        activeSubscriptions: 3,
        activeQuantity: 4,
        activePrice: "121.97",
        storeTimeZone: "America/Chicago",
      },
    ] as never);
    const load = mappings.windowLoaderFor("skio", "subscription_snapshot");
    if (!load) throw new Error("subscription_snapshot");
    await load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: "subscription_snapshot",
      window,
      runId: runId(),
      sourceTz: "America/New_York",
    });
    expect(await read((tx) => tx.select().from(subscriptionSnapshot))).toEqual([
      expect.objectContaining({
        date: "2026-12-20",
        activeSubscriptions: 3,
        activePrice: "121.970000",
        sourceTz: "America/Chicago",
      }),
    ]);
  });
});
