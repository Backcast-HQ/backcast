// Organic TikTok's and Pinterest's metrics through the semantic layer (ADR 0050), each its own
// source: TikTok's video views, engagements, bio link clicks as outbound clicks, gains and losses
// or a net change from the daily total, and reach from one stored day; Pinterest's impressions,
// Pin clicks as clicks, outbound clicks, saves and its own engagements, with no social engagements
// or rate rather than an undercount. A sourced key reads its one source, never the other's. Tenant
// isolation too. Account ids and numbers are made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  socialAccountDaily,
  socialAccountSnapshot,
  socialReach,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, querySourcedMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const verified = randomUUID();
const general = randomUUID();
const pins = randomUUID();
const pinsB = randomUUID();
const run = randomUUID();
const OPEN_ID = "-000aDemoOpenIdForTests0000000001";
const OPEN_ID_2 = "-000aDemoOpenIdForTests0000000002";
const PROFILE = "1000000000001";

const day = (
  workspaceId: string,
  connectionId: string,
  accountId: string,
  date: string,
  m: Partial<typeof socialAccountDaily.$inferInsert>,
) => ({ workspaceId, connectionId, accountId, date, sourceTz: "UTC", runId: run, ...m });

const snapshot = (connectionId: string, accountId: string, date: string, followers: number) => ({
  workspaceId: A,
  connectionId,
  accountId,
  date,
  sourceTz: "UTC",
  followers,
  runId: run,
});

describe.runIf(adminUrl)("organic TikTok's and Pinterest's social metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (workspaceId: string, brandId: string, q: Partial<MetricQuery>) =>
    c.tenant.withWorkspace(workspaceId, (tx: ScopedTx) =>
      querySourcedMetrics(tx, {
        brandId,
        metrics: [],
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-04-20T12:00:00Z"),
        ...q,
      }),
    );
  const one = async (metric: string, q: Partial<MetricQuery> = {}, ws = A, brand = brandA) =>
    (await query(ws, brand, { metrics: [metric], ...q })).rows[0]?.values[metric];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_social_tiktok_pinterest");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand] of [
      [A, "alpha", brandA],
      [B, "bravo", brandB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        for (const t of [
          "wh.social_account_daily",
          "wh.social_account_snapshot",
          "wh.social_reach",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(connections).values([
        {
          workspaceId: A,
          id: verified,
          brandId: brandA,
          provider: "tiktok",
          externalAccountId: OPEN_ID,
          name: "TikTok",
        },
        {
          workspaceId: A,
          id: general,
          brandId: brandA,
          provider: "tiktok",
          externalAccountId: OPEN_ID_2,
          name: "TikTok 2",
        },
        {
          workspaceId: A,
          id: pins,
          brandId: brandA,
          provider: "pinterest",
          externalAccountId: PROFILE,
          name: "Pinterest",
        },
      ]);
      await tx.insert(socialAccountDaily).values([
        // A Verified Business Account: gains, losses and bio link clicks.
        day(A, verified, OPEN_ID, "2026-03-02", {
          videoViews: 1000,
          likes: 60,
          comments: 6,
          shares: 4,
          followersGained: 20,
          followersLost: 5,
          outboundClicks: 3,
        }),
        day(A, verified, OPEN_ID, "2026-03-03", {
          videoViews: 2000,
          likes: 40,
          comments: 4,
          shares: 6,
          followersGained: 10,
          followersLost: 5,
          outboundClicks: 7,
        }),
        // A general account: a net change from the daily total, no gains, losses or clicks.
        day(A, general, OPEN_ID_2, "2026-03-03", {
          videoViews: 500,
          likes: 10,
          comments: 1,
          shares: 1,
          followersNetChange: 12,
        }),
        day(A, pins, PROFILE, "2026-03-02", {
          impressions: 2000,
          clicks: 100,
          outboundClicks: 25,
          saves: 40,
          platformEngagements: 165,
        }),
        day(A, pins, PROFILE, "2026-03-03", {
          impressions: 3000,
          clicks: 50,
          outboundClicks: 15,
          saves: 60,
          platformEngagements: 125,
        }),
      ]);
      await tx
        .insert(socialAccountSnapshot)
        .values([
          snapshot(verified, OPEN_ID, "2026-03-06", 10600),
          snapshot(verified, OPEN_ID, "2026-03-07", 10615),
          snapshot(pins, PROFILE, "2026-03-07", 4200),
        ]);
      await tx.insert(socialReach).values([
        {
          workspaceId: A,
          connectionId: verified,
          accountId: OPEN_ID,
          period: "day",
          date: "2026-03-02",
          sourceTz: "UTC",
          reach: 640,
          runId: run,
        },
        {
          workspaceId: A,
          connectionId: verified,
          accountId: OPEN_ID,
          period: "day",
          date: "2026-03-03",
          sourceTz: "UTC",
          reach: 700,
          runId: run,
        },
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(connections).values({
        workspaceId: B,
        id: pinsB,
        brandId: brandB,
        provider: "pinterest",
        externalAccountId: PROFILE,
        name: "Pinterest",
      });
      await tx
        .insert(socialAccountDaily)
        .values(
          day(B, pinsB, PROFILE, "2026-03-02", { impressions: 99999, outboundClicks: 99999 }),
        );
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads TikTok's views, engagements and bio link clicks, TikTok's alone", async () => {
    expect(await one("social_video_views@tiktok")).toBe("3500");
    // Likes, comments and shares: (60+6+4) + (40+4+6) + (10+1+1).
    expect(await one("social_engagements@tiktok")).toBe("132");
    expect(await one("social_outbound_clicks@tiktok")).toBe("10");
    expect(await one("social_outbound_clicks@pinterest")).toBe("40");
  });

  it("nets TikTok's gains and losses, or its change in the daily total, never both", async () => {
    expect(await one("followers_gained@tiktok")).toBe("30");
    expect(await one("followers_lost@tiktok")).toBe("10");
    // (20 - 5) + (10 - 5) from the verified account, 12 from the general one.
    expect(await one("net_followers@tiktok")).toBe("32");
    expect(await one("followers@tiktok")).toBe("10615");
  });

  it("answers TikTok's reach from one stored day of one account", async () => {
    expect(await one("social_reach@tiktok", { from: "2026-03-03", to: "2026-03-03" })).toBe("700");
    // Two days are two people counts, never summed.
    expect(await one("social_reach@tiktok", { to: "2026-03-03" })).toBeNull();
  });

  it("reads Pinterest's impressions, Pin clicks, saves and its own engagements", async () => {
    expect(await one("social_impressions@pinterest")).toBe("5000");
    expect(await one("social_clicks@pinterest")).toBe("150");
    expect(await one("social_saves@pinterest")).toBe("100");
    expect(await one("social_platform_engagements@pinterest")).toBe("290");
    expect(await one("followers@pinterest")).toBe("4200");
  });

  it("gives Pinterest no social engagements or engagement rate rather than an undercount", async () => {
    // Refused by source: Pinterest has no reactions, comments or shares by day.
    await expect(one("social_engagements@pinterest")).rejects.toThrow(/has no source pinterest/);
    await expect(one("social_engagement_rate@pinterest")).rejects.toThrow(/has no source/);
    // And read bare, as a total used to be, its rows carry none, and TikTok's no impressions.
    const bare = async (metric: string, connectionIds: string[]) =>
      (
        await c.tenant.withWorkspace(A, (tx: ScopedTx) =>
          queryMetrics(tx, {
            brandId: brandA,
            metrics: [metric],
            from: "2026-03-02",
            to: "2026-03-08",
            granularity: "total",
            now: new Date("2026-04-20T12:00:00Z"),
            connectionIds,
          }),
        )
      ).rows[0]?.values[metric];
    expect(await bare("social_engagements", [pins])).toBeNull();
    expect(await bare("social_engagement_rate", [pins])).toBeNull();
    expect(await bare("social_engagement_rate", [verified])).toBeNull();
  });

  it("never reads another workspace's profile", async () => {
    expect(await one("social_impressions@pinterest", {}, B, brandB)).toBe("99999");
    expect(await one("social_impressions@pinterest")).toBe("5000");
  });
});
