// GA4's wider data (migration 0063, ADR 0033): the campaign, device, landing page, page and event
// re-cuts. Tenant isolation on each new table, and the checks that keep query strings out and the
// folded tail apart.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  postgresError,
  webCampaignDaily,
  webDeviceDaily,
  webEventDaily,
  webLandingPageDaily,
  webPageDaily,
  webSessionsDaily,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ga4 = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();

const TABLES = [
  "wh.web_campaign_daily",
  "wh.web_device_daily",
  "wh.web_landing_page_daily",
  "wh.web_page_daily",
  "wh.web_event_daily",
];

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const fact = (workspaceId: string) => ({
  workspaceId,
  connectionId: ga4[workspaceId] ?? "",
  date: "2026-01-05",
  channelGroup: "Paid Search",
  sourceTz: "America/Chicago",
  runId: run,
});
const measures = {
  currency: "USD",
  sessions: 100,
  engagedSessions: 60,
  screenPageViews: 250,
  keyEvents: "3",
  totalRevenue: "120.10",
  userEngagementSeconds: 4200,
  newUsers: 40,
  eventCount: 900,
  addToCarts: 12,
  checkouts: 6,
  purchases: 3,
  purchaseRevenue: "150.00",
};
const page = (workspaceId: string, over: Partial<typeof webPageDaily.$inferInsert> = {}) => ({
  ...fact(workspaceId),
  pagePath: "/products/mug",
  folded: false,
  screenPageViews: 40,
  eventCount: 120,
  keyEvents: "1",
  userEngagementSeconds: 300,
  ...over,
});
const landing = (
  workspaceId: string,
  over: Partial<typeof webLandingPageDaily.$inferInsert> = {},
) => ({ ...fact(workspaceId), ...measures, landingPage: "/", folded: false, ...over });

describe.runIf(adminUrl)("wh GA4 re-cuts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_ga4");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      const brand = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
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
          id: ga4[ws] ?? "",
          brandId: brand,
          provider: "ga4",
          externalAccountId: `${slug}-ga4`,
          name: slug,
        });
      });
      for (const table of [...TABLES, "wh.web_sessions_daily"]) {
        await conn.tenant.withWorkspace(ws, (tx) =>
          tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-01-01', '2026-01-31')`,
          ),
        );
      }
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(webCampaignDaily).values({
          ...fact(ws),
          ...measures,
          campaignName: "spring_sale",
          campaignId: "20001",
          source: "google",
          medium: "cpc",
        });
        await tx.insert(webDeviceDaily).values({
          ...fact(ws),
          ...measures,
          deviceCategory: "mobile",
          newVsReturning: "new",
        });
        await tx.insert(webLandingPageDaily).values(landing(ws));
        await tx.insert(webPageDaily).values(page(ws));
        await tx.insert(webEventDaily).values({
          ...fact(ws),
          currency: "USD",
          eventName: "purchase",
          eventCount: 3,
          keyEvents: "3",
          eventValue: "150.00",
        });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    for (const table of TABLES) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.execute(sql`select distinct workspace_id from ${sql.raw(table)}`),
      );
      expect(rows.rows, table).toEqual([{ workspace_id: A }]);
      expect((await raw.query(`select * from ${table}`)).rows, table).toEqual([]);
    }
  });

  it("refuses writes into another workspace, or onto its connection", async () => {
    expect(
      (await asA((tx) => tx.insert(webPageDaily).values(page(B, { date: "2026-01-06" }))))?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(webPageDaily)
            .values(page(A, { connectionId: ga4[B] ?? "", date: "2026-01-06" })),
        )
      )?.code,
    ).toBe("23503");
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(webPageDaily))).toHaveLength(
      1,
    );
  });

  it("never stores a query string or fragment in a path", async () => {
    for (const bad of [
      page(A, { pagePath: "/products/mug?email=someone@example.com" }),
      page(A, { pagePath: "/cart#top" }),
      page(A, { pagePath: "" }),
    ]) {
      expect((await asA((tx) => tx.insert(webPageDaily).values(bad)))?.code).toBe("23514");
    }
    expect(
      (await asA((tx) => tx.insert(webLandingPageDaily).values(landing(A, { landingPage: "/?a" }))))
        ?.code,
    ).toBe("23514");
  });

  it("keeps (other) for the folded tail alone", async () => {
    expect(
      (await asA((tx) => tx.insert(webPageDaily).values(page(A, { pagePath: "(other)" }))))?.code,
    ).toBe("23514");
    expect(
      (await asA((tx) => tx.insert(webPageDaily).values(page(A, { folded: true }))))?.code,
    ).toBe("23514");
    expect(
      await asA((tx) =>
        tx.insert(webPageDaily).values(page(A, { pagePath: "(other)", folded: true })),
      ),
    ).toBeUndefined();
  });

  it("leaves the base report's new columns null on a row written without them", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(webSessionsDaily).values({
        ...fact(A),
        source: "google",
        medium: "cpc",
        currency: "USD",
        sessions: 10,
        engagedSessions: 5,
        screenPageViews: 20,
        keyEvents: "0",
        totalRevenue: "0",
        userEngagementSeconds: 100,
      }),
    );
    const [row] = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(webSessionsDaily));
    expect(row).toMatchObject({ newUsers: null, purchases: null, eventValue: null });
  });
});
