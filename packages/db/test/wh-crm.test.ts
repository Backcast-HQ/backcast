// wh.crm_* and the email and platform-app changes of migration 0042 (ADR 0022): tenant isolation,
// the deal checks, HubSpot's null email conversions, and every app kind the code knows.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  crmContactDaily,
  crmDeals,
  crmPipelines,
  emailCampaignDaily,
  PLATFORM_APP_KINDS,
  postgresError,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();

const contacts = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof crmContactDaily.$inferInsert> = {},
): typeof crmContactDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date: "2026-11-05",
  lifecycleStage: "lead",
  originalSource: "ORGANIC_SEARCH",
  sourceTz: "America/New_York",
  contacts: 3,
  runId: randomUUID(),
  ...over,
});

const deal = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof crmDeals.$inferInsert> = {},
): typeof crmDeals.$inferInsert => ({
  workspaceId,
  connectionId,
  dealId: "9001",
  createdAt: new Date("2026-11-05T15:00:00Z"),
  reportDate: "2026-11-05",
  closedAt: new Date("2026-11-20T15:00:00Z"),
  closedReportDate: "2026-11-20",
  reportTz: "America/New_York",
  pipelineId: "default",
  stageId: "closedwon",
  isClosed: true,
  isWon: true,
  amount: "123456789012.345678",
  currency: "USD",
  originalSource: "PAID_SEARCH",
  runId: randomUUID(),
  ...over,
});

const email = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof emailCampaignDaily.$inferInsert> = {},
): typeof emailCampaignDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date: "2026-11-05",
  campaignId: "777",
  sendChannel: "email",
  sourceTz: "America/New_York",
  currency: "USD",
  recipients: 100,
  delivered: 98,
  bounced: 2,
  opens: 40,
  clicks: 9,
  unsubscribes: 1,
  conversionMetricId: null,
  conversions: null,
  conversionValue: null,
  runId: randomUUID(),
  ...over,
});

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

describe.runIf(adminUrl)("wh crm", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_crm");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug, c] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const brand = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: c,
          brandId: brand,
          provider: "hubspot",
          externalAccountId: `2000${slug.length}`,
          name: slug,
        });
      });
      await conn.tenant.withWorkspace(ws, async (tx) => {
        for (const t of ["wh.crm_contact_daily", "wh.crm_deals", "wh.email_campaign_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-11-01', '2026-11-30')`,
          );
        }
      });
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(crmContactDaily).values(contacts(ws, c));
        await tx.insert(crmDeals).values(deal(ws, c));
        await tx.insert(crmPipelines).values({
          workspaceId: ws,
          connectionId: c,
          pipelineId: "default",
          stageId: "closedwon",
          pipelineLabel: "Sales Pipeline",
          stageLabel: "Closed won",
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
    for (const table of [crmContactDaily, crmDeals, crmPipelines]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(table));
      expect(rows.map((r) => r.workspaceId)).toEqual([A]);
    }
    for (const t of ["crm_contact_daily", "crm_deals", "crm_pipelines"]) {
      expect((await raw.query(`select * from wh.${t}`)).rows).toEqual([]);
    }
  });

  it("refuses writes into another workspace", async () => {
    for (const write of [
      (tx: Parameters<Parameters<typeof conn.tenant.withWorkspace>[1]>[0]) =>
        tx.insert(crmContactDaily).values(contacts(B, connB, { date: "2026-11-06" })),
      (tx: Parameters<Parameters<typeof conn.tenant.withWorkspace>[1]>[0]) =>
        tx.insert(crmDeals).values(deal(B, connB, { dealId: "9002" })),
    ]) {
      expect((await asA(write))?.code).toBe("42501");
    }
    expect(
      (await asA((tx) => tx.insert(crmDeals).values(deal(A, connB, { dealId: "9003" }))))?.code,
    ).toBe("23503");
  });

  it("keeps a deal's amount exact, and an open deal with no amount or close", async () => {
    const [won] = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(crmDeals));
    expect(won?.amount).toBe("123456789012.345678");
    await asA((tx) =>
      tx.insert(crmDeals).values(
        deal(A, connA, {
          dealId: "9010",
          closedAt: null,
          closedReportDate: null,
          isClosed: false,
          isWon: false,
          amount: null,
          currency: null,
          originalSource: "",
        }),
      ),
    );
    const [open] = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(crmDeals).where(eq(crmDeals.dealId, "9010")),
    );
    expect(open).toMatchObject({ isClosed: false, amount: null, closedReportDate: null });
  });

  it("rejects a won deal that isn't closed, a close with no day, and bad values", async () => {
    for (const over of [
      { isClosed: false },
      { closedReportDate: null },
      { closedAt: null },
      { currency: null },
      { amount: "-1" },
      { dealId: "abc" },
      { reportTz: "Mars/Olympus" },
      { stageId: "" },
    ]) {
      expect(
        (await asA((tx) => tx.insert(crmDeals).values(deal(A, connA, { dealId: "9020", ...over }))))
          ?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    expect(
      (
        await asA((tx) =>
          tx
            .insert(crmContactDaily)
            .values(contacts(A, connA, { date: "2026-11-09", contacts: 0 })),
        )
      )?.code,
    ).toBe("23514");
  });

  it("stores an email with no attributed conversions as null, all three or none", async () => {
    await asA((tx) => tx.insert(emailCampaignDaily).values(email(A, connA)));
    const [row] = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(emailCampaignDaily).where(eq(emailCampaignDaily.campaignId, "777")),
    );
    expect(row).toMatchObject({
      conversions: null,
      conversionValue: null,
      conversionMetricId: null,
    });
    expect(
      (
        await asA((tx) =>
          tx
            .insert(emailCampaignDaily)
            .values(email(A, connA, { campaignId: "778", conversions: 0 })),
        )
      )?.code,
    ).toBe("23514");
  });

  it("accepts every platform app kind the code knows", async () => {
    // A later migration that rewrites the kinds can't silently drop one.
    const { rows } = await raw.query<{ def: string }>(
      "select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'platform_apps_kind_check'",
    );
    for (const kind of PLATFORM_APP_KINDS) expect(rows[0]?.def).toContain(`'${kind}'`);
    // HubSpot's OAuth app, which the Settings → Apps form adds in its own change.
    expect(rows[0]?.def).toContain("'hubspot'");
  });

  it("goes with its connection", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, connB)),
    );
    for (const table of [crmContactDaily, crmDeals, crmPipelines]) {
      expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(table))).toEqual([]);
    }
  });
});
