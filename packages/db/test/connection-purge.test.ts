// Purging a removed connection's data a table and a month at a time (issue #25): every table that
// holds a connection's rows is covered, the steps delete only that connection's rows in their own
// workspace, and the system role lists removals still waiting.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adCampaignDaily,
  adCampaigns,
  brands,
  connect,
  connections,
  monthsBetween,
  PURGE_TABLES,
  purgeStep,
  purgeSteps,
  rawRecords,
  systemDatabase,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe("monthsBetween", () => {
  it("covers every month from the first day's to the last day's, across a year end", () => {
    expect(monthsBetween("2025-11-17", "2026-01-31")).toEqual([
      { from: "2025-11-01", to: "2025-12-01" },
      { from: "2025-12-01", to: "2026-01-01" },
      { from: "2026-01-01", to: "2026-02-01" },
    ]);
    expect(monthsBetween("2026-03-01", "2026-03-01")).toEqual([
      { from: "2026-03-01", to: "2026-04-01" },
    ]);
  });
});

const A = randomUUID();
const B = randomUUID();
const ids = {
  brandA: randomUUID(),
  brandB: randomUUID(),
  gone: randomUUID(),
  kept: randomUUID(),
  goneB: randomUUID(),
};
const DAYS = ["2025-11-17", "2025-12-31", "2026-01-01", "2026-02-28"];

describe.runIf(adminUrl)("purging a removed connection", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) =>
    conn.tenant.withWorkspace(ws, fn);

  const seed = async (tx: ScopedTx, workspaceId: string, connectionId: string) => {
    for (const date of DAYS) {
      await tx.insert(rawRecords).values({
        workspaceId,
        connectionId,
        stream: "campaign_performance_daily",
        date,
        rowKey: '["1"]',
        payload: {},
        runId: randomUUID(),
      });
      await tx.insert(adCampaignDaily).values({
        workspaceId,
        connectionId,
        date,
        campaignId: "1",
        sourceTz: "UTC",
        currency: "USD",
        impressions: 1,
        clicks: 1,
        spend: "1.00",
        runId: randomUUID(),
      });
    }
    await tx.insert(adCampaigns).values({ workspaceId, connectionId, campaignId: "1", name: "c" });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_connection_purge");
    conn = connect(db.appUrl, { max: 2 });
    for (const [ws, brandId, conns] of [
      [A, ids.brandA, [ids.gone, ids.kept]],
      [B, ids.brandB, [ids.goneB]],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `purge-${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        for (const table of ["raw.records", "wh.ad_campaign_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2025-11-01'::date, '2026-02-01'::date)`,
          );
        }
        for (const id of conns) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId,
            provider: "meta-ads",
            externalAccountId: `act_${id.slice(0, 8)}`,
            name: "Ads",
          });
          await seed(tx, ws, id);
        }
      });
    }
    // Removed, as removeConnection leaves them.
    for (const [ws, id] of [
      [A, ids.gone],
      [B, ids.goneB],
    ] as const) {
      await inWs(ws, (tx) =>
        tx
          .update(connections)
          .set({ removedAt: new Date(Date.now() - 3_600_000), enabled: false, inReports: false })
          .where(eq(connections.id, id)),
      );
    }
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("knows every raw and wh table that references a connection", async () => {
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ name: string }>(
        `select distinct n.nspname || '.' || c.relname as name
         from pg_constraint k
         join pg_class c on c.oid = k.conrelid
         join pg_namespace n on n.oid = c.relnamespace
         where k.contype = 'f' and k.confrelid = 'public.connections'::regclass
           and n.nspname in ('raw', 'wh') and not c.relispartition
         order by 1`,
      );
      expect([...PURGE_TABLES.keys()].sort()).toEqual(rows.map((r) => r.name));
    } finally {
      await admin.end();
    }
  });

  it("plans a step per month for partitioned tables and one for the rest", async () => {
    const steps = await inWs(A, (tx) => purgeSteps(tx, ids.gone));
    const months = monthsBetween("2025-11-01", "2026-02-28");
    expect(steps.filter((s) => s.table === "raw.records")).toEqual(
      months.map((m) => ({ table: "raw.records", ...m })),
    );
    expect(steps.filter((s) => s.table === "wh.ad_campaigns")).toEqual([
      { table: "wh.ad_campaigns" },
    ]);
    // Nothing for tables it has no rows in.
    expect(steps.some((s) => s.table === "wh.shopify_orders")).toBe(false);
    // A month at a time, or not at all.
    await expect(
      inWs(A, (tx) => purgeStep(tx, ids.gone, { table: "raw.records" })),
    ).rejects.toThrow(/a month at a time/);
  });

  it("deletes only that connection's rows, and only in its own workspace", async () => {
    // From another workspace, the removed connection isn't there to plan or delete.
    expect(await inWs(B, (tx) => purgeSteps(tx, ids.gone))).toEqual([]);
    const steps = await inWs(A, (tx) => purgeSteps(tx, ids.gone));
    expect(await inWs(B, (tx) => purgeStep(tx, ids.gone, { table: "wh.ad_campaigns" }))).toBe(0);
    let rows = 0;
    for (const step of steps) rows += await inWs(A, (tx) => purgeStep(tx, ids.gone, step));
    expect(rows).toBe(DAYS.length * 2 + 1);
    expect(await inWs(A, (tx) => purgeSteps(tx, ids.gone))).toEqual([]);
    const left = (ws: string) =>
      inWs(ws, async (tx) => ({
        raw: (await tx.select().from(rawRecords)).map((r) => r.connectionId),
        daily: (await tx.select().from(adCampaignDaily)).map((r) => r.connectionId),
      }));
    expect(await left(A)).toEqual({
      raw: DAYS.map(() => ids.kept),
      daily: DAYS.map(() => ids.kept),
    });
    expect(await left(B)).toEqual({
      raw: DAYS.map(() => ids.goneB),
      daily: DAYS.map(() => ids.goneB),
    });
  });

  it("lists removals waiting for their purge, in every workspace, to the system role", async () => {
    const system = systemDatabase(db.systemUrl);
    try {
      const pending = await system.pendingConnectionPurges(new Date());
      expect(pending.map((p) => p.connectionId).sort()).toEqual([ids.gone, ids.goneB].sort());
      expect(pending.find((p) => p.connectionId === ids.goneB)?.workspaceId).toBe(B);
      // Not one removed after the cutoff.
      expect(await system.pendingConnectionPurges(new Date(Date.now() - 2 * 3_600_000))).toEqual(
        [],
      );
    } finally {
      await system.close();
    }
  });
});
