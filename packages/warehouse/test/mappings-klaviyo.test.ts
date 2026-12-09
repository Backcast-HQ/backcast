// The Klaviyo mappings: campaigns and flows by channel, their names, and a load of real rows.
import { randomUUID } from "node:crypto";
import {
  clients,
  connect,
  connections,
  emailCampaignDaily,
  emailCampaigns,
  emailFlowDaily,
  emailFlows,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const send = (over: object = {}) => ({
  date: "2026-03-03",
  sendChannel: "email",
  recipients: 1000,
  delivered: 990,
  bounced: 10,
  opens: 400,
  clicks: 20,
  unsubscribes: 2,
  conversionMetricId: "DemoPO",
  conversions: 3,
  conversionValue: "96.00",
  currency: "USD",
  ...over,
});

describe("klaviyo mappings", () => {
  it("is still one stream per provider and table", () => {
    expect(() => checkWhMappings(mappings.windowMappings)).not.toThrow();
  });

  it("refuses channels, values and ids Klaviyo doesn't send", () => {
    const campaign = (over: object) =>
      mappings.campaignSendsDaily.safeParse(
        send({ campaignId: "c1", campaignName: "News", ...over }),
      ).success;
    expect(campaign({})).toBe(true);
    expect(campaign({ sendChannel: "SMS" })).toBe(false);
    expect(campaign({ conversionValue: "-1.00" })).toBe(false);
    expect(campaign({ conversionValue: 96 })).toBe(false);
    expect(campaign({ campaignId: "" })).toBe(false);
  });
});

describe.runIf(adminUrl)("klaviyo mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const connA = randomUUID();
  const connB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-03", to: "2026-03-04" };
  const landAndLoad = async (
    ws: string,
    conn: string,
    stream: string,
    key: string[],
    rows: object[],
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor("klaviyo", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/New_York",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_klaviyo_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const client = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(clients).values({
          workspaceId: ws,
          id: client,
          name: slug,
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          clientId: client,
          provider: "klaviyo",
          externalAccountId: `${slug}-klaviyo`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads campaigns by channel and flows, which add up, with their names", async () => {
    const campaign = { campaignId: "c1", campaignName: "Promotion" };
    expect(
      await landAndLoad(
        A,
        connA,
        "campaign_performance_daily",
        ["campaignId", "sendChannel"],
        [
          send(campaign),
          send({
            ...campaign,
            sendChannel: "sms",
            opens: 0,
            conversions: 1,
            conversionValue: "30.00",
          }),
        ],
      ),
    ).toBe(2);
    expect(
      await landAndLoad(
        A,
        connA,
        "flow_performance_daily",
        ["flowId", "sendChannel"],
        [
          send({
            flowId: "f1",
            flowName: "Welcome series",
            conversions: 2,
            conversionValue: "64.00",
          }),
          send({
            date: "2026-03-04",
            flowId: "f1",
            flowName: "Welcome series",
            conversions: 0,
            conversionValue: "0",
          }),
        ],
      ),
    ).toBe(2);
    const [totals] = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          campaignEmail: sql<string>`(select sum(conversion_value) from wh.email_campaign_daily where send_channel = 'email')`,
          flows: sql<string>`(select sum(conversion_value) from wh.email_flow_daily)`,
          orders: sql<string>`(select sum(conversions) from wh.email_campaign_daily) + (select sum(conversions) from wh.email_flow_daily)`,
        })
        .from(emailCampaignDaily)
        .limit(1),
    );
    expect(totals).toEqual({ campaignEmail: "96.000000", flows: "64.000000", orders: "6" });
    expect(
      await c.tenant.withWorkspace(A, (tx) =>
        tx.select({ name: emailCampaigns.name }).from(emailCampaigns),
      ),
    ).toEqual([{ name: "Promotion" }]);
    expect(
      await c.tenant.withWorkspace(A, (tx) =>
        tx.select({ name: emailFlows.name }).from(emailFlows),
      ),
    ).toEqual([{ name: "Welcome series" }]);
  });

  it("keeps each workspace's sends and names to itself", async () => {
    await landAndLoad(
      B,
      connB,
      "flow_performance_daily",
      ["flowId", "sendChannel"],
      [send({ flowId: "f1", flowName: "Bravo welcome" })],
    );
    const names = (ws: string) =>
      c.tenant.withWorkspace(ws, (tx) => tx.select({ name: emailFlows.name }).from(emailFlows));
    expect(await names(B)).toEqual([{ name: "Bravo welcome" }]);
    expect(await names(A)).toEqual([{ name: "Welcome series" }]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(emailFlowDaily))).toHaveLength(
      1,
    );
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(emailCampaignDaily))).toEqual(
      [],
    );
    // Workspace A has a campaign name; B sees none of it.
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(emailCampaigns))).toEqual([]);
  });
});
