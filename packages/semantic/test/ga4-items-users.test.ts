// GA4's items and users (ADR 0033) against a real database: items in total with the folded tail,
// by name, brand and category without it, and by nothing else; users read only for exactly a
// stored day, ISO week or month, by channel group from its own rows, never summed across periods
// or groups; and tenant isolation on every new query path.
import { randomUUID } from "node:crypto";
import { QueryRequest } from "@backcast/core";
import {
  brands,
  connect,
  connections,
  webItemDaily,
  webUsersDaily,
  webUsersMonthly,
  webUsersWeekly,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, storedPeriod, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const ga4 = randomUUID();
const ga4B = randomUUID();
const run = randomUUID();
const now = new Date("2026-04-20T12:00:00Z");
const tz = "America/New_York";

const TABLES = [
  "wh.web_item_daily",
  "wh.web_users_daily",
  "wh.web_users_weekly",
  "wh.web_users_monthly",
];

const fact = (workspaceId: string, connectionId: string, date: string) => ({
  workspaceId,
  connectionId,
  date,
  sourceTz: tz,
  runId: run,
});
const item = (
  name: string,
  brandName: string,
  category: string,
  viewed: number,
  purchased: number,
  folded = false,
) => ({
  ...fact(A, ga4, "2026-03-02"),
  itemId: folded ? "(other)" : `SKU-${name}`,
  itemName: name,
  itemBrand: brandName,
  itemCategory: category,
  folded,
  currency: "USD",
  itemsViewed: viewed,
  itemsAddedToCart: Math.round(viewed / 5),
  itemsCheckedOut: purchased + 1,
  itemsPurchased: purchased,
  itemRevenue: String(purchased * 20),
});
const users = (
  workspaceId: string,
  connectionId: string,
  date: string,
  channelGroup: string | null,
  activeUsers: number,
) => ({
  ...fact(workspaceId, connectionId, date),
  channelGroup,
  activeUsers,
  totalUsers: activeUsers + 5,
  returningUsers: Math.floor(activeUsers / 4),
});

describe.runIf(adminUrl)("GA4 items and users", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (q: Partial<MetricQuery>, workspace = A, brandId = brand) =>
    c.tenant.withWorkspace(workspace, (tx) =>
      queryMetrics(tx, {
        brandId,
        metrics: ["web_users"],
        from: "2026-03-02",
        to: "2026-03-02",
        granularity: "total",
        now,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_ga4_items_users");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brandId, conn] of [
      [A, "alpha", brand, ga4],
      [B, "bravo", brandB, ga4B],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        for (const table of TABLES) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: slug,
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId,
          provider: "ga4",
          externalAccountId: conn,
          name: "GA4 property",
        });
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx
        .insert(webItemDaily)
        .values([
          item("Blue mug", "Demo Goods", "Kitchen", 600, 30),
          item("Summer tee", "Demo Apparel", "Apparel", 300, 15),
          item("(other)", "(other)", "(other)", 100, 5, true),
        ]);
      // Each day of the week of Monday 2026-03-02, and the week and month themselves: far fewer
      // users than the days', since people come back.
      const days = Array.from({ length: 7 }, (_, i) => `2026-03-0${i + 2}`);
      await tx
        .insert(webUsersDaily)
        .values(
          days.flatMap((d) => [
            users(A, ga4, d, "Organic Search", 100),
            users(A, ga4, d, "Paid Search", 50),
            users(A, ga4, d, null, 140),
          ]),
        );
      await tx
        .insert(webUsersWeekly)
        .values([
          users(A, ga4, "2026-03-02", "Organic Search", 500),
          users(A, ga4, "2026-03-02", "Paid Search", 220),
          users(A, ga4, "2026-03-02", null, 650),
        ]);
      await tx
        .insert(webUsersMonthly)
        .values([
          users(A, ga4, "2026-03-01", "Organic Search", 1500),
          users(A, ga4, "2026-03-01", null, 1900),
        ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(webUsersWeekly).values(users(B, ga4B, "2026-03-02", null, 7)),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("answers items in total with the folded tail, and their view-to-purchase rate", async () => {
    const total = await query({
      metrics: ["items_viewed", "items_purchased", "item_revenue", "item_purchase_rate"],
    });
    expect(total.rows[0]?.values).toEqual({
      items_viewed: "1000",
      items_purchased: "50",
      item_revenue: "1000",
      item_purchase_rate: "5",
    });
  });

  it("splits items by name, brand and category without the folded tail, and by nothing else", async () => {
    const byName = await query({ metrics: ["items_purchased"], groupBy: "web.item_name" });
    expect(
      byName.rows.map((r) => [r.dimensions?.["web.item_name"], r.values.items_purchased]),
    ).toEqual([
      ["Blue mug", "30"],
      ["Summer tee", "15"],
    ]);
    const kitchen = await query({
      metrics: ["items_viewed"],
      filter: { dimension: "web.item_category", values: ["Kitchen"] },
    });
    expect(kitchen.rows[0]?.values.items_viewed).toBe("600");
    const byChannel = await query({ metrics: ["items_viewed"], groupBy: "web.channel_group" });
    expect(byChannel.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "items_viewed",
      input: "items_viewed",
      dimension: "web.channel_group",
    });
    const sessionsByItem = await query({ metrics: ["sessions"], groupBy: "web.item_brand" });
    expect(sessionsByItem.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", input: "sessions" }),
    );
  });

  it("answers users for exactly a day, a Monday-to-Sunday week or a month, never a sum of days", async () => {
    const day = await query({ metrics: ["web_users", "web_total_users", "web_returning_users"] });
    expect(day.rows[0]?.values).toEqual({
      web_users: "140",
      web_total_users: "145",
      web_returning_users: "35",
    });
    const week = await query({ from: "2026-03-02", to: "2026-03-08", granularity: "week" });
    expect(week.rows.map((r) => [r.from, r.to, r.values.web_users])).toEqual([
      ["2026-03-02", "2026-03-08", "650"],
    ]);
    const month = await query({ from: "2026-03-01", to: "2026-03-31" });
    expect(month.rows[0]?.values.web_users).toBe("1900");
    expect(month.warnings.filter((w) => w.code === "not_by_period")).toEqual([]);
    const days = await query({ from: "2026-03-02", to: "2026-03-04", granularity: "day" });
    expect(days.rows.map((r) => r.values.web_users)).toEqual(["140", "140", "140"]);
  });

  it("has no value for a span that isn't one stored period, and says why", async () => {
    const span = await query({
      metrics: ["web_users", "sessions"],
      from: "2026-03-02",
      to: "2026-03-04",
    });
    expect(span.rows[0]?.values.web_users).toBeNull();
    expect(span.warnings).toContainEqual({
      code: "not_by_period",
      metric: "web_users",
      input: "web_users",
    });
    expect(span.warnings.some((w) => w.code === "not_by_period" && w.metric === "sessions")).toBe(
      false,
    );
    // By week from a Saturday: the first week is two days, so only the whole week has a value.
    const weeks = await query({ from: "2026-02-28", to: "2026-03-08", granularity: "week" });
    expect(weeks.rows.map((r) => [r.from, r.values.web_users])).toEqual([
      ["2026-02-28", null],
      ["2026-03-02", "650"],
    ]);
  });

  it("splits users by channel group from its own rows, and refuses a filter that adds groups up", async () => {
    const byGroup = await query({
      from: "2026-03-02",
      to: "2026-03-08",
      groupBy: "web.channel_group",
    });
    expect(
      byGroup.rows.map((r) => [r.dimensions?.["web.channel_group"], r.values.web_users]),
    ).toEqual([
      ["Organic Search", "500"],
      ["Paid Search", "220"],
    ]);
    const organic = await query({
      from: "2026-03-02",
      to: "2026-03-08",
      filter: { dimension: "web.channel_group", values: ["Organic Search"] },
    });
    expect(organic.rows[0]?.values.web_users).toBe("500");
    const both = await query({
      from: "2026-03-02",
      to: "2026-03-08",
      filter: { dimension: "web.channel_group", values: ["Organic Search", "Paid Search"] },
    });
    expect(both.rows[0]?.values.web_users).toBeNull();
    expect(both.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "web_users",
      input: "web_users",
      dimension: "web.channel_group",
    });
    const bySource = await query({ groupBy: "web.source" });
    expect(bySource.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", input: "web_users" }),
    );
  });

  it("reads a week's own row, never its days': no weekly row is no data", async () => {
    await c.tenant.withWorkspace(A, (tx) =>
      tx.insert(webUsersDaily).values(users(A, ga4, "2026-03-09", null, 120)),
    );
    const week = await query({ from: "2026-03-09", to: "2026-03-15" });
    expect(week.rows[0]?.values.web_users).toBeNull();
  });

  it("answers a group with no row in a period GA4 reported as 0, and splits by platform", async () => {
    const month = await query({
      from: "2026-03-01",
      to: "2026-03-31",
      groupBy: "web.channel_group",
    });
    expect(
      month.rows.map((r) => [r.dimensions?.["web.channel_group"], r.values.web_users]),
    ).toEqual([
      ["Organic Search", "1500"],
      ["Paid Search", "0"],
    ]);
    const byPlatform = await query({ from: "2026-03-02", to: "2026-03-08", groupBy: "platform" });
    expect(byPlatform.rows.map((r) => [r.dimensions?.platform, r.values.web_users])).toEqual([
      ["ga4", "650"],
    ]);
  });

  it("knows a stored period", () => {
    expect(storedPeriod({ from: "2026-03-04", to: "2026-03-04" })).toBe("day");
    expect(storedPeriod({ from: "2026-03-02", to: "2026-03-08" })).toBe("week");
    expect(storedPeriod({ from: "2026-03-03", to: "2026-03-09" })).toBeNull();
    expect(storedPeriod({ from: "2026-02-01", to: "2026-02-28" })).toBe("month");
    expect(storedPeriod({ from: "2026-02-01", to: "2026-02-27" })).toBeNull();
  });

  it("takes the item keys on the wire", () => {
    const base = {
      brand_id: brand,
      metrics: ["items_viewed"],
      from: "2026-03-01",
      to: "2026-03-02",
      granularity: "total",
    };
    for (const key of ["web.item_name", "web.item_brand", "web.item_category"]) {
      expect(QueryRequest.safeParse({ ...base, group_by: key }).success, key).toBe(true);
    }
  });

  it("says nothing of periods for a brand with no GA4 property", async () => {
    const none = randomUUID();
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(brands).values({
        workspaceId: B,
        id: none,
        name: "no site",
        reportingTimeZone: tz,
        reportingCurrency: "USD",
      }),
    );
    const span = await query({ from: "2026-03-02", to: "2026-03-04" }, B, none);
    expect(span.rows[0]?.values.web_users).toBeNull();
    expect(span.warnings.filter((w) => w.code === "not_by_period")).toEqual([]);
  });

  it("keeps each workspace to its own rows on every new table", async () => {
    const mine = await query({ from: "2026-03-02", to: "2026-03-08" }, B, brandB);
    expect(mine.rows[0]?.values.web_users).toBe("7");
    // RLS itself: workspace B reads none of A's rows from any table these queries read, even
    // naming A's connection.
    await c.tenant.withWorkspace(B, async (tx) => {
      for (const table of [webItemDaily, webUsersDaily, webUsersWeekly, webUsersMonthly]) {
        const rows = await tx
          .select({ id: table.connectionId })
          .from(table)
          .where(inArray(table.connectionId, [ga4]));
        expect(rows).toEqual([]);
      }
    });
  });
});
