// LinkedIn Pages' organic metrics through the semantic layer (ADR 0022): impressions and clicks
// from their own columns, social engagements over impressions as a paired-rows ratio of sums, the
// organic gain as a net change with paid gains on top, paid gains as the only gross gains, and the
// follower total as a level. Tenant isolation too. Account ids and numbers are made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  socialAccountDaily,
  socialAccountSnapshot,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const org = randomUUID();
const orgB = randomUUID();
const run = randomUUID();

const day = (
  workspaceId: string,
  connectionId: string,
  date: string,
  m: Partial<typeof socialAccountDaily.$inferInsert>,
) => ({
  workspaceId,
  connectionId,
  accountId: "10000001",
  date,
  sourceTz: "UTC",
  runId: run,
  ...m,
});

describe.runIf(adminUrl)("LinkedIn Pages' organic social metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (workspaceId: string, brandId: string, q: Partial<MetricQuery>) =>
    c.tenant.withWorkspace(workspaceId, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId,
        metrics: [],
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-04-20T12:00:00Z"),
        ...q,
      }),
    );
  const one = async (metric: string, workspaceId = A, brandId = brandA) =>
    (await query(workspaceId, brandId, { metrics: [metric] })).rows[0]?.values[metric];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_social_linkedin");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conn] of [
      [A, "alpha", brandA, org],
      [B, "bravo", brandB, orgB],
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
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "linkedin-pages",
          externalAccountId: "10000001",
          name: `${slug} LinkedIn`,
        });
        for (const t of ["wh.social_account_daily", "wh.social_account_snapshot"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(socialAccountDaily).values([
        day(A, org, "2026-03-02", {
          impressions: 1000,
          clicks: 40,
          likes: 30,
          comments: 5,
          shares: 5,
          followersNetChange: -2,
          followersGainedPaid: 3,
        }),
        day(A, org, "2026-03-03", {
          impressions: 3000,
          clicks: 20,
          likes: 50,
          comments: 0,
          shares: 10,
          followersNetChange: 6,
          followersGainedPaid: 0,
        }),
      ]);
      await tx.insert(socialAccountSnapshot).values([
        {
          workspaceId: A,
          connectionId: org,
          accountId: "10000001",
          date: "2026-03-04",
          sourceTz: "UTC",
          followers: 5300,
          runId: run,
        },
        {
          workspaceId: A,
          connectionId: org,
          accountId: "10000001",
          date: "2026-03-07",
          sourceTz: "UTC",
          followers: 5321,
          runId: run,
        },
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx
        .insert(socialAccountDaily)
        .values(
          day(B, orgB, "2026-03-02", { impressions: 99999, likes: 99999, comments: 0, shares: 0 }),
        );
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("sums impressions, clicks, reactions, comments and shares from their own columns", async () => {
    expect(await one("social_impressions")).toBe("4000");
    expect(await one("social_clicks")).toBe("60");
    expect(await one("social_likes")).toBe("80");
    expect(await one("social_engagements")).toBe("100");
  });

  it("divides engagements by impressions as a ratio of sums", async () => {
    // 100 over 4000, not the days' mean of (4% + 2%) / 2.
    expect(await one("social_engagement_rate")).toBe("2.5");
  });

  it("nets the organic gain with paid gains on top, and counts only paid gains as gross", async () => {
    // (-2 + 3) + (6 + 0).
    expect(await one("net_followers")).toBe("7");
    expect(await one("followers_gained_paid")).toBe("3");
    // The organic gain is net, so gross gains are the paid ones alone (ADR 0022).
    expect(await one("followers_gained")).toBe("3");
    expect(await one("followers")).toBe("5321");
  });

  it("never reads another workspace's page", async () => {
    expect(await one("social_impressions", B, brandB)).toBe("99999");
    expect(await one("social_impressions", A, brandA)).toBe("4000");
  });
});
