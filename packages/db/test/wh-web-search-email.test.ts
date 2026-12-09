// wh web, search and email facts (migration 0009): tenant isolation on every table, ratios kept
// as sums, and the checks that keep measures honest.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clients,
  connect,
  connections,
  emailCampaignDaily,
  emailCampaigns,
  emailFlowDaily,
  emailFlows,
  postgresError,
  searchDeviceDaily,
  searchQueryDaily,
  webKeyEventDaily,
  webSessionsDaily,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const FACTS = [
  "wh.web_sessions_daily",
  "wh.web_key_event_daily",
  "wh.search_device_daily",
  "wh.search_query_daily",
  "wh.email_campaign_daily",
  "wh.email_flow_daily",
];

const web = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof webSessionsDaily.$inferInsert> = {},
): typeof webSessionsDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date: "2026-01-05",
  channelGroup: "Organic Search",
  source: "google",
  medium: "organic",
  sourceTz: "America/Chicago",
  currency: "USD",
  sessions: 100,
  engagedSessions: 60,
  screenPageViews: 250,
  keyEvents: "3",
  totalRevenue: "120.10",
  userEngagementSeconds: 4200,
  runId: run,
  ...over,
});

const search = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof searchDeviceDaily.$inferInsert> = {},
): typeof searchDeviceDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date: "2026-01-05",
  device: "MOBILE",
  sourceTz: "America/Los_Angeles",
  clicks: 10,
  impressions: 400,
  positionImpressions: "1200",
  runId: run,
  ...over,
});

const emailDay = (workspaceId: string, connectionId: string) => ({
  workspaceId,
  connectionId,
  date: "2026-01-05",
  sendChannel: "email",
  conversionMetricId: "PlacedOrder1",
  sourceTz: "UTC",
  currency: "USD",
  recipients: 1000,
  delivered: 990,
  bounced: 10,
  opens: 400,
  clicks: 40,
  unsubscribes: 2,
  conversions: 5,
  conversionValue: "250.50",
  runId: run,
});

describe.runIf(adminUrl)("wh web, search and email facts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_web_search_email");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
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
          provider: "ga4",
          externalAccountId: `${slug}-1`,
          name: slug,
        });
      });
      // Partitions in their own short transaction, before the load, as the loader does.
      for (const table of FACTS) {
        await conn.tenant.withWorkspace(ws, (tx) =>
          tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-01-01', '2026-01-31')`,
          ),
        );
      }
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(webSessionsDaily)
          .values([
            web(ws, c),
            web(ws, c, { channelGroup: "Direct", source: "(direct)", medium: "(none)" }),
          ]);
        await tx
          .insert(searchDeviceDaily)
          .values([
            search(ws, c),
            search(ws, c, { device: "DESKTOP", positionImpressions: "800" }),
          ]);
        const { device: _device, ...measures } = search(ws, c);
        await tx.insert(searchQueryDaily).values({ ...measures, query: "(other)", folded: true });
        await tx.insert(webKeyEventDaily).values(
          ["purchase", "generate_lead"].map((eventName) => ({
            workspaceId: ws,
            connectionId: c,
            date: "2026-01-05",
            channelGroup: "Organic Search",
            eventName,
            sourceTz: "America/Chicago",
            keyEvents: eventName === "purchase" ? "2" : "1",
            runId: run,
          })),
        );
        await tx.insert(emailCampaigns).values({
          workspaceId: ws,
          connectionId: c,
          campaignId: "k1",
          name: `${slug} launch`,
        });
        await tx
          .insert(emailFlows)
          .values({ workspaceId: ws, connectionId: c, flowId: "f1", name: `${slug} welcome` });
        await tx.insert(emailCampaignDaily).values({ ...emailDay(ws, c), campaignId: "k1" });
        await tx.insert(emailFlowDaily).values({ ...emailDay(ws, c), flowId: "f1" });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    for (const table of [...FACTS, "wh.email_campaigns", "wh.email_flows"]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.execute(sql`select distinct workspace_id from ${sql.raw(table)}`),
      );
      expect(rows.rows ?? rows, table).toEqual([{ workspace_id: A }]);
      expect((await raw.query(`select * from ${table}`)).rows, table).toEqual([]);
    }
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    expect(
      (await asA((tx) => tx.insert(webSessionsDaily).values(web(B, connB, { date: "2026-01-06" }))))
        ?.code,
    ).toBe("42501");
    expect(
      (await asA((tx) => tx.insert(webSessionsDaily).values(web(A, connB, { date: "2026-01-06" }))))
        ?.code,
    ).toBe("23503");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(emailFlowDaily)
            .values({ ...emailDay(B, connB), date: "2026-01-06", flowId: "f1" }),
        )
      )?.code,
    ).toBe("42501");
    await conn.tenant.withWorkspace(A, async (tx) => {
      const results = [
        await tx
          .delete(webSessionsDaily)
          .where(eq(webSessionsDaily.connectionId, connB))
          .returning(),
        await tx
          .delete(searchDeviceDaily)
          .where(eq(searchDeviceDaily.connectionId, connB))
          .returning(),
        await tx
          .delete(searchQueryDaily)
          .where(eq(searchQueryDaily.connectionId, connB))
          .returning(),
        await tx
          .delete(emailCampaignDaily)
          .where(eq(emailCampaignDaily.connectionId, connB))
          .returning(),
        await tx.delete(emailFlowDaily).where(eq(emailFlowDaily.connectionId, connB)).returning(),
        await tx
          .update(emailFlows)
          .set({ name: "x" })
          .where(eq(emailFlows.connectionId, connB))
          .returning(),
      ];
      expect(results).toEqual([[], [], [], [], [], []]);
    });
    const bWeb = await conn.tenant.withWorkspace(B, (tx) => tx.select().from(webSessionsDaily));
    expect(bWeb).toHaveLength(2);
  });

  it("builds rates as ratios of sums", async () => {
    const [row] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          position: sql<string>`round(sum(${searchDeviceDaily.positionImpressions}) / sum(${searchDeviceDaily.impressions}), 4)`,
        })
        .from(searchDeviceDaily),
    );
    // (1200 + 800) / (400 + 400) = 2.5, the same whichever device ranks better.
    expect(row?.position).toBe("2.5000");
  });

  it("rejects negative counts, unknown devices and channels, bad zones and currencies", async () => {
    const rejected = [
      () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx.insert(webSessionsDaily).values(web(A, connA, { date: "2026-01-07", sessions: -1 })),
        ),
      () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx
            .insert(webSessionsDaily)
            .values(web(A, connA, { date: "2026-01-08", sourceTz: "CST" })),
        ),
      () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx
            .insert(webSessionsDaily)
            .values(web(A, connA, { date: "2026-01-09", currency: "usd" })),
        ),
      () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx
            .insert(webSessionsDaily)
            .values(web(A, connA, { date: "2026-01-10", channelGroup: "" })),
        ),
      () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx
            .insert(webSessionsDaily)
            .values(web(A, connA, { date: "2026-01-11", keyEvents: "-1" })),
        ),
      () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx
            .insert(searchDeviceDaily)
            .values(search(A, connA, { date: "2026-01-07", device: "WATCH" as "MOBILE" })),
        ),
      () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx
            .insert(searchDeviceDaily)
            .values(search(A, connA, { date: "2026-01-08", positionImpressions: "-1" })),
        ),
      () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx.insert(emailCampaignDaily).values({
            ...emailDay(A, connA),
            date: "2026-01-07",
            campaignId: "k1",
            sendChannel: "Mobile Push",
          }),
        ),
      () =>
        conn.tenant.withWorkspace(A, (tx) =>
          tx
            .insert(emailFlowDaily)
            .values({ ...emailDay(A, connA), date: "2026-01-07", flowId: "f1", bounced: -1 }),
        ),
    ];
    for (const [i, attempt] of rejected.entries()) {
      expect((await failure(attempt()))?.code, `case ${i}`).toBe("23514");
    }
  });

  it("keeps each channel of a flow-day apart, and takes channels Klaviyo adds", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(emailFlowDaily).values([
        { ...emailDay(A, connA), flowId: "f1", sendChannel: "sms", opens: 0, clicks: 12 },
        { ...emailDay(A, connA), flowId: "f1", sendChannel: "mobile_push", opens: 0, clicks: 3 },
      ]),
    );
    const byChannel = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ channel: emailFlowDaily.sendChannel, delivered: emailFlowDaily.delivered })
        .from(emailFlowDaily)
        .where(eq(emailFlowDaily.date, "2026-01-05"))
        .orderBy(emailFlowDaily.sendChannel),
    );
    // An email report filters on email and sees only the 990 emails delivered.
    expect(byChannel).toEqual([
      { channel: "email", delivered: 990 },
      { channel: "mobile_push", delivered: 990 },
      { channel: "sms", delivered: 990 },
    ]);
  });

  it("keeps a real search for (other) apart from the folded tail", async () => {
    const { device: _device, ...measures } = search(A, connA);
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(searchQueryDaily).values({ ...measures, query: "(other)", clicks: 1 }),
    );
    const rows = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ folded: searchQueryDaily.folded, clicks: searchQueryDaily.clicks })
        .from(searchQueryDaily)
        .orderBy(searchQueryDaily.folded),
    );
    expect(rows).toEqual([
      { folded: false, clicks: 1 },
      { folded: true, clicks: 10 },
    ]);
    const f = await asA((tx) =>
      tx
        .insert(searchQueryDaily)
        .values({ ...measures, date: "2026-01-06", query: "shoes", folded: true }),
    );
    expect(f?.code).toBe("23514");
  });

  it("filters key events by type", async () => {
    const [row] = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ purchases: sql<string>`sum(${webKeyEventDaily.keyEvents})` })
        .from(webKeyEventDaily)
        .where(eq(webKeyEventDaily.eventName, "purchase")),
    );
    expect(row?.purchases).toBe("2.000000");
  });

  it("keeps a renamed flow's history together", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.update(emailFlows).set({ name: "Welcome series" }).where(eq(emailFlows.flowId, "f1")),
    );
    const named = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ name: emailFlows.name, recipients: emailFlowDaily.recipients })
        .from(emailFlowDaily)
        .leftJoin(
          emailFlows,
          sql`${emailFlows.workspaceId} = ${emailFlowDaily.workspaceId}
            and ${emailFlows.connectionId} = ${emailFlowDaily.connectionId}
            and ${emailFlows.flowId} = ${emailFlowDaily.flowId}`,
        )
        .where(eq(emailFlowDaily.sendChannel, "email")),
    );
    expect(named).toEqual([{ name: "Welcome series", recipients: 1000 }]);
  });
});
