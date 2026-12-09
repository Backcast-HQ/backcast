// The group load: whole Shopify orders rebuilt from raw on every day they touch, with report dates
// in the client's zone.
import { randomUUID } from "node:crypto";
import { ContractViolationError, dayIn, PermanentError } from "@backcast/connectors-sdk";
import {
  clients,
  connect,
  connections,
  shopifySales,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  checkWhMappings,
  defineWhGroupMapping,
  defineWhMapping,
  loadWhGroups,
  rawDestination,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();

const saleLine = z.object({
  date: z.iso.date(),
  saleId: z.string(),
  orderId: z.string(),
  happenedAt: z.iso.datetime(),
  actionType: z.string(),
  lineType: z.string(),
  quantity: z.int(),
  totalAmount: z.string(),
  currency: z.string(),
});
type SaleLine = z.infer<typeof saleLine>;

const sales = defineWhGroupMapping({
  provider: "shopify",
  stream: "sales",
  table: shopifySales,
  group: shopifySales.orderId,
  payload: saleLine,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      reportDate: dayIn(row.happenedAt, ctx.reportTz),
      saleId: row.saleId,
      orderId: row.orderId,
      happenedAt: new Date(row.happenedAt),
      reportTz: ctx.reportTz,
      currency: row.currency,
      actionType: row.actionType,
      lineType: row.lineType,
      quantity: row.quantity,
      totalAmount: row.totalAmount,
      totalDiscountBeforeTaxes: "0",
      totalTax: "0",
      runId: ctx.runId,
    },
  ],
});

// 03:00 UTC: the previous evening in New York.
const line = (saleId: string, orderId: string, day: string, amount: string): SaleLine => ({
  date: day,
  saleId,
  orderId,
  happenedAt: `${day}T03:00:00Z`,
  actionType: amount.startsWith("-") ? "return" : "order",
  lineType: "product",
  quantity: 1,
  totalAmount: amount,
  currency: "USD",
});

describe.runIf(adminUrl)("group load", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const land = (workspaceId: string, connectionId: string, rows: SaleLine[]) =>
    rawDestination({
      db: conn,
      workspaceId,
      runId: randomUUID(),
      streams: [{ name: "sales", key: ["saleId"], restateBy: "orderId" }],
    }).replaceGroups(
      connectionId,
      "sales",
      "orderId",
      [...new Set(rows.map((r) => r.orderId))],
      rows,
    );
  const load = (
    workspaceId: string,
    connectionId: string,
    groups: string[],
    over: Partial<Parameters<typeof loadWhGroups<SaleLine, typeof shopifySales>>[0]> = {},
  ) =>
    loadWhGroups({
      db: conn,
      workspaceId,
      connectionId,
      stream: "sales",
      groups,
      runId: randomUUID(),
      sourceTz: "UTC",
      reportTz: "America/New_York",
      mapping: sales,
      ...over,
    });
  const whRows = async (workspaceId: string, connectionId: string) =>
    (
      await conn.tenant.withWorkspace(workspaceId, (tx) =>
        tx.select().from(shopifySales).where(eq(shopifySales.connectionId, connectionId)),
      )
    )
      .map((r) => [r.orderId, r.saleId, r.reportDate, r.totalAmount])
      .sort();

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_groups");
    conn = connect(db.appUrl, { max: 4 });
    for (const [ws, slug, c] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const client = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(clients).values({
          workspaceId: ws,
          id: client,
          name: slug,
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: c,
          clientId: client,
          provider: "shopify",
          externalAccountId: `${slug}.myshopify.com`,
          name: slug,
        });
      });
    }
    await land(A, connA, [
      line("s1", "o1", "2026-06-01", "100.00"),
      line("s2", "o2", "2026-12-01", "50.00"),
    ]);
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("maps every line of the groups, dated in the client's zone", async () => {
    expect(await load(A, connA, ["o1", "o2"])).toBe(2);
    expect(await whRows(A, connA)).toEqual([
      ["o1", "s1", "2026-05-31", "100.000000"],
      ["o2", "s2", "2026-11-30", "50.000000"],
    ]);
  });

  it("replaces a whole order when a return arrives months later, and leaves other orders", async () => {
    await land(A, connA, [
      line("s1", "o1", "2026-06-01", "100.00"),
      line("s3", "o1", "2026-12-10", "-40.00"),
    ]);
    expect(await load(A, connA, ["o1"])).toBe(2);
    expect(await whRows(A, connA)).toEqual([
      ["o1", "s1", "2026-05-31", "100.000000"],
      ["o1", "s3", "2026-12-09", "-40.000000"],
      ["o2", "s2", "2026-11-30", "50.000000"],
    ]);
  });

  it("moves every line to its new day when the client changes zone, without doubling", async () => {
    expect(await load(A, connA, ["o1", "o2", "o1"], { reportTz: "Asia/Tokyo" })).toBe(3);
    expect(await whRows(A, connA)).toEqual([
      ["o1", "s1", "2026-06-01", "100.000000"],
      ["o1", "s3", "2026-12-10", "-40.000000"],
      ["o2", "s2", "2026-12-01", "50.000000"],
    ]);
  });

  it("loads only the workspace's own connection", async () => {
    expect(await load(B, connA, ["o1", "o2"])).toBe(0);
    expect(await whRows(A, connA)).toHaveLength(3);
    expect(await whRows(B, connA)).toEqual([]);
  });

  it("refuses rows outside the groups being loaded, and keeps the old rows", async () => {
    const stray = defineWhGroupMapping({
      ...sales,
      map: (row, ctx) => sales.map(row, ctx).map((r) => ({ ...r, orderId: "o9" })),
    });
    await expect(load(A, connA, ["o2"], { mapping: stray })).rejects.toBeInstanceOf(
      ContractViolationError,
    );
    expect(await whRows(A, connA)).toHaveLength(3);
    expect(await load(A, connA, [])).toBe(0);
  });

  it("lands lines two days off the source day, at the month edge, when zones are far apart", async () => {
    // 00:30 on 1 July in Kiritimati (UTC+14) is the morning of 29 June in Pago Pago (UTC-11).
    await land(A, connA, [
      { ...line("s7", "o7", "2026-07-01", "10.00"), happenedAt: "2026-06-30T10:30:00Z" },
    ]);
    expect(await load(A, connA, ["o7"], { reportTz: "Pacific/Pago_Pago" })).toBe(1);
    const rows = await whRows(A, connA);
    expect(rows.find((r) => r[0] === "o7")).toEqual(["o7", "s7", "2026-06-29", "10.000000"]);
  });

  it("fails for good on a zone that isn't one, or a mapping that throws", async () => {
    await expect(load(A, connA, ["o2"], { reportTz: "America/NewYork" })).rejects.toBeInstanceOf(
      PermanentError,
    );
    const throwing = defineWhGroupMapping({
      ...sales,
      map: () => {
        throw new RangeError("bad zone");
      },
    });
    await expect(load(A, connA, ["o2"], { mapping: throwing })).rejects.toBeInstanceOf(
      ContractViolationError,
    );
  });

  it("counts group mappings in the one-stream-per-table check", () => {
    const window = defineWhMapping({
      provider: "shopify",
      stream: "sales_daily",
      table: sales.table as never,
      payload: saleLine,
      map: () => [],
    });
    expect(() => checkWhMappings([sales, window])).toThrow(/maps both sales and sales_daily/);
  });
});
