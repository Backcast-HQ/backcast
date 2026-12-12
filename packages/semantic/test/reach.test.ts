// Reach and frequency at the platform's own period (ADR 0002, 0035) against a real database: a
// result row answers only when it covers exactly one stored week or month of one account or one
// campaign, null with not_by_period otherwise, never a sum; and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  adCampaigns,
  adReach,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, storedPeriod, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const meta = randomUUID();
const google = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");

const row = (
  connectionId: string,
  period: "week" | "month",
  date: string,
  campaignId: string | null,
  reach: number,
  impressions: number,
) => ({
  workspaceId: A,
  connectionId,
  period,
  date,
  campaignId,
  sourceTz: "America/New_York",
  reach,
  impressions,
  runId: run,
});

describe("storedPeriod", () => {
  it("is a Monday-to-Sunday week or a calendar month, nothing else", () => {
    expect(storedPeriod({ from: "2026-03-02", to: "2026-03-08" })).toBe("week");
    expect(storedPeriod({ from: "2026-03-03", to: "2026-03-09" })).toBeNull();
    expect(storedPeriod({ from: "2026-02-01", to: "2026-02-28" })).toBe("month");
    expect(storedPeriod({ from: "2026-12-01", to: "2026-12-31" })).toBe("month");
    expect(storedPeriod({ from: "2026-03-01", to: "2026-03-30" })).toBeNull();
    // June 1st 2026 is a Monday: the range says which.
    expect(storedPeriod({ from: "2026-06-01", to: "2026-06-07" })).toBe("week");
    expect(storedPeriod({ from: "2026-06-01", to: "2026-06-30" })).toBe("month");
  });
});

describe.runIf(adminUrl)("reach at the platform's period", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery>) =>
    inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: ["reach", "frequency"],
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_reach");
    c = connect(db.appUrl, { max: 2 });
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(
        [
          [meta, "meta-ads"],
          [google, "google-ads"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: A,
          id,
          brandId: brand,
          provider,
          externalAccountId: id,
          name: `${provider} account`,
        })),
      );
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: meta, campaignId: "m1", name: "Prospecting" },
        { workspaceId: A, connectionId: meta, campaignId: "m2", name: "Retargeting" },
        { workspaceId: A, connectionId: google, campaignId: "g1", name: "Video" },
      ]);
      await tx.execute(
        sql`select ensure_month_partitions('wh.ad_reach'::regclass, '2026-02-01', '2026-03-31')`,
      );
      await tx.insert(adReach).values([
        row(meta, "week", "2026-03-02", null, 1000, 3000),
        row(meta, "week", "2026-03-02", "m1", 700, 2000),
        row(meta, "week", "2026-03-02", "m2", 400, 1000),
        row(meta, "week", "2026-03-09", null, 1100, 3300),
        row(meta, "week", "2026-03-16", null, 500, 900), // the current week, to date
        row(meta, "month", "2026-02-01", null, 4000, 12000),
        row(google, "week", "2026-03-09", "g1", 300, 600),
      ]);
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("answers a stored week from the account's row, with frequency within it", async () => {
    const r = await query({});
    expect(r.rows[0]?.values).toEqual({ reach: "1000", frequency: "3" });
    expect(r.warnings).toEqual([]);
  });

  it("answers by week and by month, never summing weeks", async () => {
    const weeks = await query({ from: "2026-03-02", to: "2026-03-15", granularity: "week" });
    expect(weeks.rows.map((x) => x.values.reach)).toEqual(["1000", null]);
    // Week 03-09 has Meta's account row and a Google campaign with no account row: no answer.
    expect(weeks.warnings).toContainEqual({
      code: "not_by_period",
      metric: "reach",
      input: "reach",
      periods: ["month", "week"],
    });
    const months = await query({ from: "2026-02-01", to: "2026-02-28", granularity: "month" });
    expect(months.rows[0]?.values.reach).toBe("4000");
    const twoWeeks = await query({ from: "2026-03-02", to: "2026-03-15" });
    expect(twoWeeks.rows[0]?.values.reach).toBeNull();
    expect(twoWeeks.warnings.map((w) => w.code)).toContain("not_by_period");
  });

  it("answers per platform, and the current week to date", async () => {
    const r = await query({ from: "2026-03-09", to: "2026-03-15", groupBy: "platform" });
    expect(r.rows.map((x) => [x.dimensions?.platform, x.values.reach])).toEqual([
      ["google-ads", null],
      ["meta-ads", "1100"],
    ]);
    // Asked whole, the current week answers through yesterday with the stored reach to date.
    const current = await query({ from: "2026-03-16", to: "2026-03-22", granularity: "week" });
    expect(current.rows).toEqual([
      { from: "2026-03-16", to: "2026-03-19", values: { reach: "500", frequency: "1.8" } },
    ]);
  });

  it("answers per campaign only when a row holds one campaign", async () => {
    const r = await query({ groupBy: "campaign_name" });
    expect(r.rows.map((x) => [x.dimensions?.campaign_name, x.values.reach])).toEqual([
      ["Prospecting", "700"],
      ["Retargeting", "400"],
    ]);
    const one = await query({ filter: { dimension: "campaign_name", values: ["Retargeting"] } });
    expect(one.rows[0]?.values).toEqual({ reach: "400", frequency: "2.5" });
    const both = await query({
      filter: { dimension: "campaign_name", values: ["Retargeting", "Prospecting"] },
    });
    expect(both.rows[0]?.values.reach).toBeNull();
    const google = await query({
      from: "2026-03-09",
      to: "2026-03-15",
      filter: { dimension: "platform", values: ["google-ads"] },
      groupBy: "campaign_name",
    });
    expect(google.rows.map((x) => x.values.reach)).toEqual(["300"]);
  });

  it("can't be split by a source's own breakdown", async () => {
    const r = await query({ groupBy: "web.channel_group" });
    expect(r.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "reach",
      input: "reach",
      dimension: "web.channel_group",
    });
  });

  it("reads nothing of another workspace", async () => {
    const r = await c.tenant.withWorkspace(B, async (tx) =>
      tx
        .select()
        .from(adReach)
        .where(sql`true`),
    );
    expect(r).toEqual([]);
  });
});
