// The wh load: raw rows for a window, mapped and swapped into a wh fact table by delete-and-insert.
import { randomUUID } from "node:crypto";
import { ContractViolationError, PermanentError, runSync } from "@backcast/connectors-sdk";
import { fakeAdsConnector, fakeAdsServer, testContext } from "@backcast/connectors-sdk/testing";
import {
  adCampaignDaily,
  clients,
  connect,
  connections,
  rawRecords,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { checkWhMappings, defineWhMapping, loadWh, rawDestination } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();
const WINDOW = { from: "2026-11-08", to: "2026-12-07" };

// The fake connector's stream, mapped as a real ads mapping would be. Fake Ads has no
// conversions field, so conversions stay null: no data, not zero.
const payload = z.object({
  date: z.iso.date(),
  campaignId: z.string(),
  impressions: z.int().nonnegative(),
  clicks: z.int().nonnegative(),
  spend: z.string(),
  currency: z.string(),
});
const fakeAds = defineWhMapping({
  provider: "fake-ads",
  stream: "ad_performance_daily",
  table: adCampaignDaily,
  payload,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      campaignId: row.campaignId,
      sourceTz: ctx.sourceTz,
      currency: row.currency,
      impressions: row.impressions,
      clicks: row.clicks,
      spend: row.spend,
      runId: ctx.runId,
    },
  ],
});

describe.runIf(adminUrl)("wh load", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const load = (
    workspaceId: string,
    connectionId: string,
    over: Partial<
      Parameters<typeof loadWh<z.infer<typeof payload>, typeof adCampaignDaily>>[0]
    > = {},
  ) =>
    loadWh({
      db: conn,
      workspaceId,
      connectionId,
      stream: "ad_performance_daily",
      window: WINDOW,
      runId: randomUUID(),
      sourceTz: "America/Chicago",
      mapping: fakeAds,
      ...over,
    });
  const rawCount = async (workspaceId: string, connectionId: string, to = WINDOW.to) =>
    (
      await conn.tenant.withWorkspace(workspaceId, (tx) =>
        tx
          .select()
          .from(rawRecords)
          .where(
            sql`${rawRecords.connectionId} = ${connectionId} and ${rawRecords.date} between ${WINDOW.from} and ${to}`,
          ),
      )
    ).length;
  const whRows = (workspaceId: string, connectionId: string) =>
    conn.tenant.withWorkspace(workspaceId, (tx) =>
      tx.select().from(adCampaignDaily).where(eq(adCampaignDaily.connectionId, connectionId)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_load");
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
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: c,
          clientId: client,
          provider: "fake-ads",
          externalAccountId: `${slug}-1`,
          name: slug,
        });
      });
      const result = await runSync(
        fakeAdsConnector,
        "ad_performance_daily",
        testContext({
          config: { accountId: "1234" },
          credentials: { apiToken: "test-token-123" },
          http: fakeAdsServer().handler,
          connectionId: c,
        }),
        rawDestination({
          db: conn,
          workspaceId: ws,
          runId: randomUUID(),
          streams: fakeAdsConnector.streams,
        }),
        {
          today: "2026-12-07",
          mode: "incremental",
          state: null,
          now: () => "2026-12-07T12:00:00Z",
          sleep: async () => {},
        },
      );
      expect(result.error).toBeUndefined();
    }
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("maps every raw row in the window into wh, exactly, and again gives the same rows", async () => {
    const loaded = await load(A, connA);
    const rows = await whRows(A, connA);
    expect(rows).toHaveLength(loaded);
    expect(loaded).toBe(await rawCount(A, connA));
    expect(loaded).toBeGreaterThan(40); // four weeks, two campaigns
    expect(rows[0]).toMatchObject({ sourceTz: "America/Chicago", conversions: null });
    const [spend] = await conn.tenant
      .withWorkspace(A, (tx) =>
        tx.execute<{ raw: string; wh: string }>(sql`
        select (select sum((payload->>'spend')::numeric) from raw.records
                 where connection_id = ${connA} and date between ${WINDOW.from} and ${WINDOW.to})::text as raw,
               (select sum(spend) from wh.ad_campaign_daily where connection_id = ${connA})::text as wh`),
      )
      .then((r) => r.rows);
    expect(Number(spend?.wh)).toBeGreaterThan(0);
    expect(spend?.wh).toBe(Number(spend?.raw).toFixed(6));
    expect(await load(A, connA)).toBe(loaded);
    expect(await whRows(A, connA)).toHaveLength(loaded);
  });

  it("follows raw when raw is restated, deleting what raw no longer holds", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(rawRecords)
        .where(sql`${rawRecords.connectionId} = ${connA} and ${rawRecords.date} = ${WINDOW.to}`),
    );
    expect(await load(A, connA)).toBe(await rawCount(A, connA));
    expect(await rawCount(A, connA)).toBeGreaterThan(0);
    expect((await whRows(A, connA)).some((r) => r.date === WINDOW.to)).toBe(false);
  });

  it("loads only the workspace's own connection", async () => {
    // A can't read B's raw rows, so a load for B's connection under A finds nothing and deletes
    // nothing of B's.
    await load(B, connB);
    expect(await load(A, connB)).toBe(0);
    expect(await whRows(B, connB)).toHaveLength(await rawCount(B, connB));
    expect(await whRows(A, connB)).toEqual([]);
  });

  it("fails loudly when raw rows no longer match the mapping, and keeps the old rows", async () => {
    const before = await whRows(A, connA);
    const drifted = defineWhMapping({
      ...fakeAds,
      payload: payload.extend({ reach: z.int() }).transform(({ reach: _reach, ...row }) => row),
    });
    await expect(load(A, connA, { mapping: drifted })).rejects.toThrow(
      /don't match the fake-ads mapping: reach is invalid_type/,
    );
    expect(await whRows(A, connA)).toHaveLength(before.length);
  });

  it("refuses mapped rows the table rejects, or dated outside the window", async () => {
    const negative = defineWhMapping({
      ...fakeAds,
      map: (row, ctx) => fakeAds.map(row, ctx).map((r) => ({ ...r, spend: "-1" })),
    });
    await expect(load(A, connA, { mapping: negative })).rejects.toBeInstanceOf(
      ContractViolationError,
    );
    const shifted = defineWhMapping({
      ...fakeAds,
      map: (row, ctx) => fakeAds.map(row, ctx).map((r) => ({ ...r, date: "2026-12-08" })),
    });
    await expect(load(A, connA, { mapping: shifted })).rejects.toThrow(/outside 2026-11-08/);
    await expect(load(A, connA, { stream: "other" })).rejects.toBeInstanceOf(PermanentError);
    const elsewhere = defineWhMapping({
      ...fakeAds,
      map: (row, ctx) => fakeAds.map(row, ctx).map((r) => ({ ...r, connectionId: connB })),
    });
    await expect(load(A, connA, { mapping: elsewhere })).rejects.toThrow(
      /another workspace or connection/,
    );
    const huge = defineWhMapping({
      ...fakeAds,
      map: (row, ctx) => fakeAds.map(row, ctx).map((r) => ({ ...r, spend: "1e20" })),
    });
    await expect(load(A, connA, { mapping: huge })).rejects.toBeInstanceOf(ContractViolationError);
    await expect(load(A, connA, { window: { from: WINDOW.to, to: WINDOW.from } })).rejects.toThrow(
      /backwards/,
    );
  });

  it("reads a big window a page at a time and loads every row", async () => {
    const date = "2026-10-15";
    const window = { from: date, to: date };
    const rows = Array.from({ length: 6000 }, (_, i) => ({
      date,
      campaignId: `c${i}`,
      impressions: 1,
      clicks: 0,
      spend: "0.01",
      currency: "USD",
    }));
    await rawDestination({
      db: conn,
      workspaceId: A,
      runId: randomUUID(),
      streams: fakeAdsConnector.streams,
    }).replaceWindow(connA, "ad_performance_daily", window, rows);
    expect(await load(A, connA, { window })).toBe(6000);
    const [sum] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ spend: sql<string>`sum(${adCampaignDaily.spend})` })
        .from(adCampaignDaily)
        .where(
          sql`${adCampaignDaily.connectionId} = ${connA} and ${adCampaignDaily.date} = ${date}`,
        ),
    );
    expect(sum?.spend).toBe("60.000000");
  });

  it("refuses two streams of one provider feeding the same table", () => {
    expect(() => checkWhMappings([fakeAds])).not.toThrow();
    expect(() => checkWhMappings([fakeAds, { ...fakeAds, stream: "pmax_daily" }])).toThrow(
      /maps both ad_performance_daily and pmax_daily into wh.ad_campaign_daily/,
    );
    expect(() => checkWhMappings([fakeAds, { ...fakeAds, provider: "other-ads" }])).not.toThrow();
  });
});
