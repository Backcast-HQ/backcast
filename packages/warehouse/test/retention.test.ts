// No resurrection (ADR 0025): restating, backfilling or replaying from raw never writes wh rows,
// or makes partitions, for months past the limit, nor clears a wh month raw can no longer refill.
import { randomUUID } from "node:crypto";
import { dayIn } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  shopifySales,
  workspaces,
  type Connection,
} from "@backcast/db";
import { loadFloors } from "@backcast/core";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  defineWhGroupMapping,
  defineWhMapping,
  loadWh,
  loadWhGroups,
  rawDestination,
} from "../src/index.ts";

const WS = randomUUID();
const CONN = randomUUID();
// wh keeps from March 2025; raw holds every month landed below.
const KEEP = "2025-03-01";

const adRow = z.object({
  date: z.iso.date(),
  campaignId: z.string(),
  spend: z.string(),
});
const ads = defineWhMapping({
  provider: "fake-ads",
  stream: "ads",
  table: adCampaignDaily,
  payload: adRow,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      sourceTz: ctx.sourceTz,
      currency: "USD",
      impressions: 1,
      clicks: 1,
      spend: row.spend,
      runId: ctx.runId,
    },
  ],
});

const saleRow = z.object({
  date: z.iso.date(),
  saleId: z.string(),
  orderId: z.string(),
  amount: z.string(),
});
const sales = defineWhGroupMapping({
  provider: "shopify",
  stream: "sales",
  table: shopifySales,
  group: shopifySales.orderId,
  payload: saleRow,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      reportDate: dayIn(`${row.date}T12:00:00Z`, ctx.reportTz),
      saleId: row.saleId,
      orderId: row.orderId,
      happenedAt: new Date(`${row.date}T12:00:00Z`),
      reportTz: ctx.reportTz,
      currency: "USD",
      actionType: row.amount.startsWith("-") ? "return" : "order",
      lineType: "product",
      quantity: 1,
      totalAmount: row.amount,
      totalDiscountBeforeTaxes: "0",
      totalTax: "0",
      runId: ctx.runId,
    },
  ],
});

describe.runIf(adminUrl)("no resurrection past the wh retention limit", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let admin: pg.Client;
  const partitions = async (parent: string) =>
    (
      await admin.query<{ name: string }>(
        `select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid
         where i.inhparent = $1::regclass order by 1`,
        [parent],
      )
    ).rows.map((r) => r.name);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_retention");
    conn = connect(db.appUrl, { max: 4 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    const brand = randomUUID();
    await conn.tenant.withWorkspace(WS, async (tx) => {
      await tx.insert(workspaces).values({ id: WS, name: "kept", slug: "kept" });
      await tx.insert(brands).values({
        workspaceId: WS,
        id: brand,
        name: "kept",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: WS,
        id: CONN,
        brandId: brand,
        provider: "fake-ads",
        externalAccountId: "kept-1",
        name: "kept",
      });
    });
  });

  afterAll(async () => {
    await admin?.end();
    await conn?.close();
    await db?.drop();
  });

  it("clips a window load to the kept months, and creates no partition before them", async () => {
    const raw = rawDestination({
      db: conn,
      workspaceId: WS,
      runId: randomUUID(),
      streams: [{ name: "ads", key: ["date", "campaignId"] }],
    });
    const window = { from: "2025-01-15", to: "2025-03-10" };
    const rows = ["2025-01-20", "2025-02-14", "2025-03-01", "2025-03-09"].map((date) => ({
      date,
      campaignId: "c1",
      spend: "10.00",
    }));
    await raw.replaceWindow(CONN, "ads", window, rows);
    const opts = {
      db: conn,
      workspaceId: WS,
      connectionId: CONN,
      stream: "ads",
      runId: randomUUID(),
      sourceTz: "UTC",
      mapping: ads,
      keepFrom: KEEP,
    };
    // A backfill or restatement straddling the limit loads only the kept days.
    expect(await loadWh({ ...opts, window })).toBe(2);
    // A window entirely past it loads nothing at all.
    expect(await loadWh({ ...opts, window: { from: "2025-01-01", to: "2025-02-28" } })).toBe(0);
    const wh = await conn.tenant.withWorkspace(WS, (tx) =>
      tx.select().from(adCampaignDaily).where(eq(adCampaignDaily.connectionId, CONN)),
    );
    expect(wh.map((r) => r.date).sort()).toEqual(["2025-03-01", "2025-03-09"]);
    // raw, kept longer, still has every month; wh never had the old ones made.
    expect(await partitions("raw.records")).toEqual([
      "records_p202501",
      "records_p202502",
      "records_p202503",
    ]);
    expect(await partitions("wh.ad_campaign_daily")).toEqual(["ad_campaign_daily_p202503"]);
  });

  it("keeps the rows a window load can't see when the limit moves on", async () => {
    // Loaded with everything kept, then replayed under the limit: kept days are rebuilt, and the
    // rows before it are left to the retention job, never rewritten.
    const opts = {
      db: conn,
      workspaceId: WS,
      connectionId: CONN,
      stream: "ads",
      runId: randomUUID(),
      sourceTz: "UTC",
      mapping: ads,
      window: { from: "2025-03-01", to: "2025-03-10" },
    };
    expect(await loadWh({ ...opts, keepFrom: null })).toBe(2);
    expect(await loadWh({ ...opts, keepFrom: "2025-03-05" })).toBe(1);
    const wh = await conn.tenant.withWorkspace(WS, (tx) =>
      tx.select().from(adCampaignDaily).where(eq(adCampaignDaily.connectionId, CONN)),
    );
    expect(wh.map((r) => r.date).sort()).toEqual(["2025-03-01", "2025-03-09"]);
  });

  it("lands an old order's new lines and leaves its lines past the limit out", async () => {
    const raw = rawDestination({
      db: conn,
      workspaceId: WS,
      runId: randomUUID(),
      streams: [{ name: "sales", key: ["saleId"], restateBy: "orderId" }],
    });
    // Ordered in January 2025, past the limit; returned in April, within it.
    const lines = [
      { date: "2025-01-10", saleId: "s1", orderId: "o1", amount: "50.00" },
      { date: "2025-04-02", saleId: "s2", orderId: "o1", amount: "-50.00" },
    ];
    await raw.replaceGroups(CONN, "sales", "orderId", ["o1"], lines);
    const loaded = await loadWhGroups({
      db: conn,
      workspaceId: WS,
      connectionId: CONN,
      stream: "sales",
      groups: ["o1"],
      runId: randomUUID(),
      sourceTz: "UTC",
      reportTz: "UTC",
      mapping: sales,
      keepFrom: KEEP,
    });
    expect(loaded).toBe(1);
    const wh = await conn.tenant.withWorkspace(WS, (tx) =>
      tx.select().from(shopifySales).where(eq(shopifySales.connectionId, CONN)),
    );
    expect(wh.map((r) => [r.saleId, r.reportDate])).toEqual([["s2", "2025-04-02"]]);
    expect(await partitions("wh.shopify_sales")).toEqual(["shopify_sales_p202504"]);
  });

  it("with wh kept longer than raw, never clears a wh month raw can't refill", async () => {
    const conn2 = randomUUID();
    await conn.tenant.withWorkspace(WS, async (tx) => {
      const [brand] = await tx.select({ id: brands.id }).from(brands);
      await tx.insert(connections).values({
        workspaceId: WS,
        id: conn2,
        brandId: brand?.id ?? "",
        provider: "fake-ads",
        externalAccountId: "kept-2",
        name: "kept 2",
      });
    });
    const window = { from: "2024-11-01", to: "2025-04-30" };
    const rows = ["2024-11-05", "2025-01-20", "2025-03-09", "2025-04-02"].map((date) => ({
      date,
      campaignId: "c2",
      spend: "5.00",
    }));
    const land = (keepFrom: string | null) =>
      rawDestination({
        db: conn,
        workspaceId: WS,
        runId: randomUUID(),
        streams: [{ name: "ads", key: ["date", "campaignId"] }],
        keepFrom,
      }).replaceWindow(conn2, "ads", window, rows);
    const opts = {
      db: conn,
      workspaceId: WS,
      connectionId: conn2,
      stream: "ads",
      runId: randomUUID(),
      sourceTz: "UTC",
      mapping: ads,
      window,
    };
    const whDays = async () =>
      (
        await conn.tenant.withWorkspace(WS, (tx) =>
          tx.select().from(adCampaignDaily).where(eq(adCampaignDaily.connectionId, conn2)),
        )
      )
        .map((r) => r.date)
        .sort();
    // Everything kept: every month loads.
    await land(null);
    expect(await loadWh({ ...opts, keepFrom: null })).toBe(4);
    // Now raw keeps 13 months and wh 25, on March 15, 2026: raw from March 2025, wh from March
    // 2024. raw's older months are gone (the job dropped them).
    const floors = loadFloors({ rawMonths: 13, whMonths: 25 }, new Date("2026-03-15T00:00:00Z"));
    expect(floors).toMatchObject({ raw: "2025-03-01", wh: "2025-03-01" });
    await admin.query(`delete from raw.records where connection_id = $1 and date < '2025-03-01'`, [
      conn2,
    ]);
    // A restatement over the whole window lands only raw's kept days, and refills wh only there:
    // November and January stay in wh, though raw can no longer rebuild them.
    await land(floors.raw);
    expect(await loadWh({ ...opts, keepFrom: floors.wh })).toBe(2);
    expect(await whDays()).toEqual(["2024-11-05", "2025-01-20", "2025-03-09", "2025-04-02"]);
    // And raw made no partition for the months it no longer keeps.
    expect(
      (
        await admin.query(
          `select count(*)::int as n from raw.records where connection_id = $1 and date < '2025-03-01'`,
          [conn2],
        )
      ).rows,
    ).toEqual([{ n: 0 }]);
  });
});
