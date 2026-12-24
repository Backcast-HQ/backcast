// The Omnisend mappings: campaigns and automations by channel, as campaigns and flows in the email
// tables, with their names, and a load kept to its workspace.
import { randomUUID } from "node:crypto";
import {
  brands,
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
  delivered: 988,
  bounced: 12,
  opens: 420,
  clicks: 25,
  unsubscribes: 3,
  conversionMetricId: "omnisend_attributed_order",
  conversions: 4,
  conversionValue: "180.50",
  currency: "USD",
  ...over,
});

describe("omnisend mappings", () => {
  it("is still one stream per provider and table", () => {
    expect(() => checkWhMappings(mappings.windowMappings)).not.toThrow();
  });

  it("refuses channels, values and ids Omnisend's connector doesn't send", () => {
    const campaign = (over: object) =>
      mappings.omnisendCampaignDay.safeParse(
        send({ campaignId: "c1", campaignName: "News", ...over }),
      ).success;
    expect(campaign({})).toBe(true);
    expect(campaign({ sendChannel: "mobile_push" })).toBe(true);
    expect(campaign({ sendChannel: "SMS" })).toBe(false);
    expect(campaign({ conversionValue: "-1.00" })).toBe(false);
    expect(campaign({ conversionMetricId: "Placed Order" })).toBe(false);
    expect(campaign({ campaignId: "" })).toBe(false);
  });
});

describe.runIf(adminUrl)("omnisend mappings, loaded", () => {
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
    const load = mappings.windowLoaderFor("omnisend", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/Denver",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_omnisend_mappings");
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
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "omnisend",
          externalAccountId: `${slug}-omnisend`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads campaigns by channel and automations as flows, with their names", async () => {
    const campaign = { campaignId: "c1", campaignName: "Example newsletter" };
    expect(
      await landAndLoad(
        A,
        connA,
        "campaign_daily",
        ["campaignId", "sendChannel"],
        [
          send(campaign),
          send({
            ...campaign,
            sendChannel: "sms",
            opens: 0,
            conversions: 1,
            conversionValue: "40.00",
          }),
        ],
      ),
    ).toBe(2);
    expect(
      await landAndLoad(
        A,
        connA,
        "automation_daily",
        ["automationId", "sendChannel"],
        [
          send({ automationId: "a1", automationName: "Example welcome series" }),
          send({
            date: "2026-03-04",
            automationId: "a1",
            automationName: "Example welcome series",
            sendChannel: "mobile_push",
            opens: 0,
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
          metric: sql<string>`(select string_agg(distinct conversion_metric_id, ',') from wh.email_flow_daily)`,
        })
        .from(emailCampaignDaily)
        .limit(1),
    );
    expect(totals).toEqual({
      campaignEmail: "180.500000",
      flows: "180.500000",
      orders: "9",
      metric: "omnisend_attributed_order",
    });
    expect(
      await c.tenant.withWorkspace(A, (tx) =>
        tx.select({ name: emailCampaigns.name }).from(emailCampaigns),
      ),
    ).toEqual([{ name: "Example newsletter" }]);
    expect(
      await c.tenant.withWorkspace(A, (tx) =>
        tx.select({ id: emailFlows.flowId, name: emailFlows.name }).from(emailFlows),
      ),
    ).toEqual([{ id: "a1", name: "Example welcome series" }]);
  });

  it("keeps each workspace's sends and names to itself", async () => {
    await landAndLoad(
      B,
      connB,
      "automation_daily",
      ["automationId", "sendChannel"],
      [send({ automationId: "a1", automationName: "Bravo welcome" })],
    );
    const names = (ws: string) =>
      c.tenant.withWorkspace(ws, (tx) => tx.select({ name: emailFlows.name }).from(emailFlows));
    expect(await names(B)).toEqual([{ name: "Bravo welcome" }]);
    expect(await names(A)).toEqual([{ name: "Example welcome series" }]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(emailFlowDaily))).toHaveLength(
      1,
    );
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(emailCampaignDaily))).toEqual(
      [],
    );
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(emailCampaigns))).toEqual([]);
  });
});
