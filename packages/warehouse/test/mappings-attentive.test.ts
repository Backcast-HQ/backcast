// The Attentive mappings (ADR 0055): one-time messages as the email tables' campaigns, automated
// ones as flows, by channel and with their names, and a load kept to its workspace. Every name and
// number is made up.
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
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const send = (over: object = {}) => ({
  date: "2026-03-03",
  messageId: "9001",
  messageName: "Example weekend sale",
  sendChannel: "sms",
  recipients: 400,
  // A text's delivered is its sends: the feed has no text delivery event.
  delivered: 400,
  bounced: 0,
  opens: 0,
  clicks: 30,
  unsubscribes: 2,
  conversionMetricId: "attentive_attributed_order",
  conversions: 3,
  conversionValue: "150.97",
  currency: "USD",
  ...over,
});

describe("attentive mappings", () => {
  it("is still one stream per provider and table", () => {
    expect(() => checkWhMappings(mappings.windowMappings)).not.toThrow();
  });

  it("refuses channels, values and ids Attentive's connector doesn't send", () => {
    const ok = (over: object) => mappings.attentiveMessageDay.safeParse(send(over)).success;
    expect(ok({})).toBe(true);
    expect(ok({ sendChannel: "email", delivered: 380, bounced: 20, opens: 150 })).toBe(true);
    expect(ok({ sendChannel: "mobile_push" })).toBe(false);
    expect(ok({ sendChannel: "TEXT" })).toBe(false);
    expect(ok({ conversionValue: "-1.00" })).toBe(false);
    expect(ok({ conversionMetricId: "omnisend_attributed_order" })).toBe(false);
    expect(ok({ messageId: "" })).toBe(false);
    // The connector never sends a subscriber, and a stray column fails nothing but lands nowhere.
    expect(mappings.attentiveMessageDay.parse(send({ phone: "15550000001" }))).not.toHaveProperty(
      "phone",
    );
  });
});

describe.runIf(adminUrl)("attentive mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const connA = randomUUID();
  const connB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-03", to: "2026-03-04" };
  const landAndLoad = async (ws: string, conn: string, stream: string, rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key: ["messageId", "sendChannel"] }],
    }).replaceWindow(conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor("attentive", stream);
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
    db = await migratedDatabase("backcast_wh_attentive_mappings");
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
          provider: "attentive",
          externalAccountId: `${slug}@sftp.example.com`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads one-time messages as campaigns and automated ones as flows, by channel", async () => {
    expect(
      await landAndLoad(A, connA, "campaign_daily", [
        send(),
        send({
          messageId: "9002",
          messageName: "Example gift guide",
          sendChannel: "email",
          recipients: 300,
          delivered: 290,
          bounced: 10,
          opens: 120,
        }),
      ]),
    ).toBe(2);
    expect(
      await landAndLoad(A, connA, "journey_daily", [
        send({ messageId: "9100", messageName: "Example welcome text" }),
        send({ date: "2026-03-04", messageId: "9100", messageName: "Example welcome text" }),
      ]),
    ).toBe(2);
    const campaigns = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          id: emailCampaignDaily.campaignId,
          channel: emailCampaignDaily.sendChannel,
          recipients: emailCampaignDaily.recipients,
          delivered: emailCampaignDaily.delivered,
          metric: emailCampaignDaily.conversionMetricId,
          value: emailCampaignDaily.conversionValue,
        })
        .from(emailCampaignDaily)
        .orderBy(asc(emailCampaignDaily.campaignId)),
    );
    expect(campaigns).toEqual([
      {
        id: "9001",
        channel: "sms",
        recipients: 400,
        delivered: 400,
        metric: "attentive_attributed_order",
        value: "150.970000",
      },
      {
        id: "9002",
        channel: "email",
        recipients: 300,
        delivered: 290,
        metric: "attentive_attributed_order",
        value: "150.970000",
      },
    ]);
    expect(
      await c.tenant.withWorkspace(A, (tx) =>
        tx
          .select({ name: emailCampaigns.name })
          .from(emailCampaigns)
          .orderBy(asc(emailCampaigns.name)),
      ),
    ).toEqual([{ name: "Example gift guide" }, { name: "Example weekend sale" }]);
    expect(
      await c.tenant.withWorkspace(A, (tx) =>
        tx.select({ id: emailFlows.flowId, name: emailFlows.name }).from(emailFlows),
      ),
    ).toEqual([{ id: "9100", name: "Example welcome text" }]);
  });

  it("keeps each workspace's sends and names to itself", async () => {
    await landAndLoad(B, connB, "journey_daily", [
      send({ messageId: "9100", messageName: "Bravo welcome" }),
    ]);
    const names = (ws: string) =>
      c.tenant.withWorkspace(ws, (tx) => tx.select({ name: emailFlows.name }).from(emailFlows));
    expect(await names(B)).toEqual([{ name: "Bravo welcome" }]);
    expect(await names(A)).toEqual([{ name: "Example welcome text" }]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(emailFlowDaily))).toHaveLength(
      1,
    );
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(emailCampaignDaily))).toEqual(
      [],
    );
  });
});
