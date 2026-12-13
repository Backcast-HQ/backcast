// A period table's load (wh.ad_reach, ADR 0035): a platform's week and month streams share the
// table, each load restating only its own period's rows, and each workspace's rows stay its own.
import { randomUUID } from "node:crypto";
import { ContractViolationError } from "@backcast/connectors-sdk";
import {
  adCampaignDaily,
  adReach,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { checkWhMappings, defineWhMapping, loadWh, rawDestination } from "../src/index.ts";

const payload = z.object({
  date: z.iso.date(),
  /** Empty for the whole account: a raw key column can't be left out. */
  campaignId: z.string(),
  reach: z.int().nonnegative(),
  impressions: z.int().nonnegative(),
  period: z.enum(["week", "month"]).optional(),
});
const reachMapping = (stream: string, period: "week" | "month") =>
  defineWhMapping({
    provider: "fake-ads",
    stream,
    table: adReach,
    period,
    payload,
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        // A test row may claim another period, to check the load refuses it.
        period: row.period ?? period,
        date: row.date,
        campaignId: row.campaignId || null,
        sourceTz: ctx.sourceTz,
        reach: row.reach,
        impressions: row.impressions,
        runId: ctx.runId,
      },
    ],
  });
const weekly = reachMapping("reach_weekly", "week");
const monthly = reachMapping("reach_monthly", "month");

describe("period mappings", () => {
  it("lets one provider's week and month streams share a period table, but not two of one period", () => {
    expect(() => checkWhMappings([weekly, monthly])).not.toThrow();
    expect(() => checkWhMappings([weekly, reachMapping("reach_again", "week")])).toThrow(
      /one stream per provider/,
    );
    // A stream into a period table must name its period, and only one into a period table may.
    const { period: _p, ...unnamed } = weekly;
    expect(() => checkWhMappings([unnamed])).toThrow(/without naming its period/);
    expect(() =>
      checkWhMappings([
        { provider: "fake-ads", stream: "x", table: adCampaignDaily, period: "week" },
      ]),
    ).toThrow(/names a period/);
  });
});

describe.runIf(adminUrl)("period table load", () => {
  const A = randomUUID();
  const B = randomUUID();
  const connA = randomUUID();
  const connB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const land = async (
    ws: string,
    conn: string,
    mapping: typeof weekly,
    window: { from: string; to: string },
    rows: object[],
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: mapping.stream, key: ["campaignId"] }],
    }).replaceWindow(conn, mapping.stream, window, rows as never);
    return loadWh({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: mapping.stream,
      window,
      runId: randomUUID(),
      sourceTz: "UTC",
      mapping,
      keepFrom: null,
    });
  };
  const stored = (ws: string, conn: string) =>
    c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({
          period: adReach.period,
          start: adReach.date,
          campaign: adReach.campaignId,
          reach: adReach.reach,
        })
        .from(adReach)
        .where(eq(adReach.connectionId, conn))
        .orderBy(asc(adReach.period), asc(adReach.date)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_period");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const brand = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "fake-ads",
          externalAccountId: `${slug}-ads`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("restates a week without touching the month that shares its days", async () => {
    // June 2026 starts on a Monday: the week and the month share a start.
    await land(A, connA, monthly, { from: "2026-06-01", to: "2026-06-30" }, [
      { date: "2026-06-01", campaignId: "c1", reach: 9000, impressions: 30000 },
    ]);
    await land(A, connA, weekly, { from: "2026-06-01", to: "2026-06-14" }, [
      { date: "2026-06-01", campaignId: "c1", reach: 2000, impressions: 5000 },
      { date: "2026-06-08", campaignId: "c1", reach: 2500, impressions: 6000 },
    ]);
    // The week stream runs again with one week restated: the month stays.
    expect(
      await land(A, connA, weekly, { from: "2026-06-01", to: "2026-06-14" }, [
        { date: "2026-06-01", campaignId: "c1", reach: 2100, impressions: 5100 },
      ]),
    ).toBe(1);
    expect(await stored(A, connA)).toEqual([
      { period: "month", start: "2026-06-01", campaign: "c1", reach: 9000 },
      { period: "week", start: "2026-06-01", campaign: "c1", reach: 2100 },
    ]);
  });

  it("refuses a row of another period from a stream", async () => {
    await expect(
      land(A, connA, weekly, { from: "2026-07-06", to: "2026-07-12" }, [
        { date: "2026-07-06", campaignId: "c1", reach: 1, impressions: 1, period: "month" },
      ]),
    ).rejects.toBeInstanceOf(ContractViolationError);
  });

  it("keeps each workspace's reach to itself", async () => {
    await land(B, connB, weekly, { from: "2026-06-01", to: "2026-06-07" }, [
      { date: "2026-06-01", campaignId: "", reach: 700, impressions: 900 },
    ]);
    expect(await stored(B, connB)).toEqual([
      // The account row: no campaign.
      { period: "week", start: "2026-06-01", campaign: null, reach: 700 },
    ]);
    const seen = await c.tenant.withWorkspace(A, (tx) =>
      tx.selectDistinct({ conn: adReach.connectionId }).from(adReach),
    );
    expect(seen).toEqual([{ conn: connA }]);
  });
});
