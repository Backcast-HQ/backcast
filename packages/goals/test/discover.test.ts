// Discovery (ADR 0011): campaigns and flows with data become live, unassigned efforts, once each;
// names and dates follow the platform until a person edits them; one workspace never sees another's.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  brands,
  connect,
  connections,
  effortLinks,
  efforts,
  emailCampaignDaily,
  emailCampaigns,
  emailFlowDaily,
  emailFlows,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { discoverEfforts, endOf } from "../src/index.ts";

/** The last complete day in these tests. */
const through = "2026-03-20";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const meta = randomUUID();
const klaviyo = randomUUID();
const hubspot = randomUUID();
const mailchimp = randomUUID();
const omnisend = randomUUID();
const attentive = randomUUID();
const metaB = randomUUID();
const run = randomUUID();

const adDay = (workspaceId: string, connectionId: string, campaignId: string, date: string) => ({
  workspaceId,
  connectionId,
  date,
  campaignId,
  sourceTz: "UTC",
  currency: "USD",
  impressions: 100,
  clicks: 1,
  spend: "1.00",
  runId: run,
});
const sends = { recipients: 10, delivered: 9, bounced: 1, opens: 5, clicks: 2, unsubscribes: 0 };
const conversions = { conversionMetricId: "m1", conversions: 1, conversionValue: "10.00" };
const zone = { sourceTz: "UTC" };

describe.runIf(adminUrl)("discoverEfforts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const discoverMeta = (opts: { through?: string; since?: string } = {}) =>
    inA((tx) =>
      discoverEfforts(
        tx,
        { workspaceId: A, brandId: brandA, id: meta, provider: "meta-ads" },
        { through, ...opts },
      ),
    );
  const effortFor = (externalId: string) =>
    inA(async (tx) => {
      const [row] = await tx
        .select({ effort: efforts })
        .from(effortLinks)
        .innerJoin(efforts, eq(efforts.id, effortLinks.effortId))
        .where(eq(effortLinks.externalId, externalId));
      return row?.effort;
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_goals_discover");
    c = connect(db.appUrl, { max: 4 });
    const setups = [
      {
        ws: A,
        brand: brandA,
        conns: [
          [meta, "meta-ads"],
          [klaviyo, "klaviyo"],
          [hubspot, "hubspot"],
          [mailchimp, "mailchimp"],
          [omnisend, "omnisend"],
          [attentive, "attentive"],
        ],
      },
      { ws: B, brand: brandB, conns: [[metaB, "meta-ads"]] },
    ] as const;
    for (const { ws, brand, conns } of setups) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `d-${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "Store",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        for (const [id, provider] of conns) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId: brand,
            provider,
            externalAccountId: id.slice(0, 8),
            name: provider,
          });
        }
        for (const table of [
          "wh.ad_campaign_daily",
          "wh.email_campaign_daily",
          "wh.email_flow_daily",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-01-01', '2026-03-31')`,
          );
        }
      });
    }
    await inA(async (tx) => {
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: meta, campaignId: "running", name: "Spring prospecting" },
        { workspaceId: A, connectionId: meta, campaignId: "ended", name: "January retargeting" },
        // Created on the platform but never delivered: no effort.
        { workspaceId: A, connectionId: meta, campaignId: "draft", name: "Draft" },
      ]);
      await tx
        .insert(adCampaignDaily)
        .values([
          adDay(A, meta, "running", "2026-02-01"),
          adDay(A, meta, "running", "2026-03-20"),
          adDay(A, meta, "ended", "2026-01-05"),
          adDay(A, meta, "ended", "2026-01-31"),
        ]);
      await tx.insert(emailCampaigns).values({
        workspaceId: A,
        connectionId: klaviyo,
        campaignId: "sms-1",
        name: "Flash sale text",
      });
      await tx.insert(emailCampaignDaily).values({
        workspaceId: A,
        connectionId: klaviyo,
        date: "2026-03-10",
        campaignId: "sms-1",
        sendChannel: "sms",
        currency: "USD",
        ...zone,
        ...sends,
        ...conversions,
        runId: run,
      });
      await tx.insert(emailFlows).values({
        workspaceId: A,
        connectionId: klaviyo,
        flowId: "welcome",
        name: "Welcome series",
      });
      const flowDay = (date: string, sendChannel: string, recipients: number) => ({
        workspaceId: A,
        connectionId: klaviyo,
        date,
        flowId: "welcome",
        sendChannel,
        currency: "USD",
        ...zone,
        ...sends,
        recipients,
        delivered: 0,
        ...conversions,
        runId: run,
      });
      await tx
        .insert(emailFlowDaily)
        .values([
          flowDay("2026-03-01", "email", 5000),
          flowDay("2026-03-02", "sms", 1),
          flowDay("2026-03-03", "sms", 1),
          flowDay("2026-03-04", "sms", 1),
        ]);
      await tx.insert(emailCampaigns).values({
        workspaceId: A,
        connectionId: klaviyo,
        campaignId: "chat-1",
        name: "Chat blast",
      });
      await tx.insert(emailCampaignDaily).values({
        workspaceId: A,
        connectionId: klaviyo,
        date: "2026-03-12",
        campaignId: "chat-1",
        sendChannel: "whatsapp",
        currency: "USD",
        ...zone,
        ...sends,
        ...conversions,
        runId: run,
      });
    });
    await inA(async (tx) => {
      await tx.insert(emailCampaigns).values({
        workspaceId: A,
        connectionId: hubspot,
        campaignId: "901",
        name: "Demo newsletter",
      });
      // HubSpot attributes no conversions to an email (ADR 0026).
      await tx.insert(emailCampaignDaily).values({
        workspaceId: A,
        connectionId: hubspot,
        date: "2026-03-05",
        campaignId: "901",
        sendChannel: "email",
        currency: "USD",
        ...zone,
        ...sends,
        conversionMetricId: null,
        conversions: null,
        conversionValue: null,
        runId: run,
      });
    });
    await inA(async (tx) => {
      await tx.insert(emailCampaigns).values({
        workspaceId: A,
        connectionId: mailchimp,
        campaignId: "c000000001",
        name: "Demo December newsletter",
      });
      await tx.insert(emailCampaignDaily).values({
        workspaceId: A,
        connectionId: mailchimp,
        date: "2026-03-06",
        campaignId: "c000000001",
        sendChannel: "email",
        currency: "USD",
        ...zone,
        ...sends,
        conversionMetricId: "mailchimp_ecommerce_orders",
        conversions: 2,
        conversionValue: "80",
        runId: run,
      });
    });
    await inA(async (tx) => {
      // Omnisend's campaigns and automations, each counting its attributed orders.
      const omnisendSends = {
        workspaceId: A,
        connectionId: omnisend,
        currency: "USD",
        ...zone,
        ...sends,
        conversionMetricId: "omnisend_attributed_order",
        conversions: 1,
        conversionValue: "40.00",
        runId: run,
      };
      await tx.insert(emailCampaigns).values({
        workspaceId: A,
        connectionId: omnisend,
        campaignId: "os-c1",
        name: "Example text offer",
      });
      await tx.insert(emailCampaignDaily).values({
        ...omnisendSends,
        date: "2026-03-06",
        campaignId: "os-c1",
        sendChannel: "sms",
      });
      await tx.insert(emailFlows).values({
        workspaceId: A,
        connectionId: omnisend,
        flowId: "os-a1",
        name: "Example browse reminder",
      });
      await tx.insert(emailFlowDaily).values([
        { ...omnisendSends, date: "2026-03-02", flowId: "os-a1", sendChannel: "mobile_push" },
        { ...omnisendSends, date: "2026-03-09", flowId: "os-a1", sendChannel: "mobile_push" },
      ]);
    });
    await inA(async (tx) => {
      // Attentive's messages: a one-time text as a campaign, an automated email as a flow.
      const attentiveSends = {
        workspaceId: A,
        connectionId: attentive,
        currency: "USD",
        ...zone,
        ...sends,
        conversionMetricId: "attentive_attributed_order",
        conversions: 1,
        conversionValue: "55.99",
        runId: run,
      };
      await tx.insert(emailCampaigns).values({
        workspaceId: A,
        connectionId: attentive,
        campaignId: "9001",
        name: "Example weekend sale",
      });
      await tx.insert(emailCampaignDaily).values({
        ...attentiveSends,
        date: "2026-03-07",
        campaignId: "9001",
        sendChannel: "sms",
      });
      await tx.insert(emailFlows).values({
        workspaceId: A,
        connectionId: attentive,
        flowId: "9200",
        name: "Example cart reminder",
      });
      await tx.insert(emailFlowDaily).values({
        ...attentiveSends,
        date: "2026-03-03",
        flowId: "9200",
        sendChannel: "email",
      });
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx
        .insert(adCampaigns)
        .values({ workspaceId: B, connectionId: metaB, campaignId: "b-camp", name: "B campaign" });
      await tx.insert(adCampaignDaily).values(adDay(B, metaB, "b-camp", "2026-03-01"));
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("dates an object's end once it's had no data for a week", () => {
    expect(endOf("2026-03-20", "2026-03-20")).toBeNull();
    expect(endOf("2026-03-14", "2026-03-20")).toBeNull();
    // Seven whole days without data, the 14th to the 20th.
    expect(endOf("2026-03-13", "2026-03-20")).toBe("2026-03-13");
  });

  it("makes one live, unassigned effort per paid campaign with data", async () => {
    expect(await discoverMeta()).toEqual({ created: 2, refreshed: 0 });
    expect(await effortFor("running")).toMatchObject({
      name: "Spring prospecting",
      channel: "paid_social",
      origin: "discovered",
      status: "active",
      engagementId: null,
      brandId: brandA,
      startsOn: "2026-02-01",
      endsOn: null,
    });
    expect(await effortFor("ended")).toMatchObject({
      startsOn: "2026-01-05",
      endsOn: "2026-01-31",
    });
    expect(await effortFor("draft")).toBeUndefined();
  });

  it("creates nothing twice, and never sees another workspace's campaigns", async () => {
    expect(await discoverMeta()).toEqual({ created: 0, refreshed: 0 });
    const all = await inA((tx) => tx.select({ id: efforts.id }).from(efforts));
    expect(all).toHaveLength(2);
    expect(await effortFor("b-camp")).toBeUndefined();
  });

  it("takes each email campaign and flow's own channel", async () => {
    const result = await inA((tx) =>
      discoverEfforts(
        tx,
        { workspaceId: A, brandId: brandA, id: klaviyo, provider: "klaviyo" },
        { through },
      ),
    );
    expect(result.created).toBe(3);
    expect(await effortFor("sms-1")).toMatchObject({ name: "Flash sale text", channel: "sms" });
    // More days on SMS, but far more sent by email: email.
    expect(await effortFor("welcome")).toMatchObject({
      name: "Welcome series",
      channel: "email",
      startsOn: "2026-03-01",
    });
    // A send channel we don't know yet isn't counted as email.
    expect(await effortFor("chat-1")).toMatchObject({ channel: "other" });
  });

  it("makes an email campaign effort for each HubSpot marketing email", async () => {
    const result = await inA((tx) =>
      discoverEfforts(
        tx,
        { workspaceId: A, brandId: brandA, id: hubspot, provider: "hubspot" },
        { through },
      ),
    );
    expect(result.created).toBe(1);
    expect(await effortFor("901")).toMatchObject({
      name: "Demo newsletter",
      channel: "email",
      startsOn: "2026-03-05",
    });
  });

  it("makes an email campaign effort for each Mailchimp campaign", async () => {
    const result = await inA((tx) =>
      discoverEfforts(
        tx,
        { workspaceId: A, brandId: brandA, id: mailchimp, provider: "mailchimp" },
        { through },
      ),
    );
    expect(result.created).toBe(1);
    expect(await effortFor("c000000001")).toMatchObject({
      name: "Demo December newsletter",
      channel: "email",
      startsOn: "2026-03-06",
    });
  });

  it("makes an effort for each Omnisend campaign and automation, on its own channel", async () => {
    const result = await inA((tx) =>
      discoverEfforts(
        tx,
        { workspaceId: A, brandId: brandA, id: omnisend, provider: "omnisend" },
        { through },
      ),
    );
    expect(result.created).toBe(2);
    expect(await effortFor("os-c1")).toMatchObject({
      name: "Example text offer",
      channel: "sms",
      startsOn: "2026-03-06",
    });
    expect(await effortFor("os-a1")).toMatchObject({
      name: "Example browse reminder",
      channel: "push",
      startsOn: "2026-03-02",
    });
  });

  it("makes an effort for each Attentive message, on its own channel", async () => {
    const result = await inA((tx) =>
      discoverEfforts(
        tx,
        { workspaceId: A, brandId: brandA, id: attentive, provider: "attentive" },
        { through },
      ),
    );
    expect(result.created).toBe(2);
    expect(await effortFor("9001")).toMatchObject({
      name: "Example weekend sale",
      channel: "sms",
      startsOn: "2026-03-07",
    });
    expect(await effortFor("9200")).toMatchObject({
      name: "Example cart reminder",
      channel: "email",
      startsOn: "2026-03-03",
    });
  });

  it("follows renames and backfilled history until a person edits the effort", async () => {
    await inA(async (tx) => {
      await tx
        .update(adCampaigns)
        .set({ name: "Spring prospecting v2" })
        .where(eq(adCampaigns.campaignId, "running"));
      await tx.insert(adCampaignDaily).values(adDay(A, meta, "running", "2026-01-15"));
    });
    expect((await discoverMeta()).refreshed).toBe(1);
    expect(await effortFor("running")).toMatchObject({
      name: "Spring prospecting v2",
      startsOn: "2026-01-15",
    });

    const running = await effortFor("running");
    await inA((tx) =>
      tx
        .update(efforts)
        .set({ name: "Spring push", nameEdited: true, startsOn: "2026-02-01", datesEdited: true })
        .where(eq(efforts.id, running?.id ?? "")),
    );
    await inA((tx) =>
      tx
        .update(adCampaigns)
        .set({ name: "Renamed again" })
        .where(eq(adCampaigns.campaignId, "running")),
    );
    await discoverMeta();
    expect(await effortFor("running")).toMatchObject({
      name: "Spring push",
      startsOn: "2026-02-01",
    });
  });

  it("never brings back an archived effort's campaign", async () => {
    const ended = await effortFor("ended");
    await inA((tx) =>
      tx
        .update(efforts)
        .set({ status: "archived" })
        .where(eq(efforts.id, ended?.id ?? "")),
    );
    expect((await discoverMeta()).created).toBe(0);
    expect(await effortFor("ended")).toMatchObject({ status: "archived" });
  });

  it("links a new campaign once when two discoveries race", async () => {
    await inA(async (tx) => {
      await tx
        .insert(adCampaigns)
        .values({ workspaceId: A, connectionId: meta, campaignId: "new", name: "New" });
      await tx.insert(adCampaignDaily).values(adDay(A, meta, "new", "2026-03-19"));
    });
    const results = await Promise.all([discoverMeta(), discoverMeta()]);
    expect(results.map((r) => r.created).sort()).toEqual([0, 1]);
    const named = await inA((tx) =>
      tx
        .select()
        .from(efforts)
        .where(and(eq(efforts.name, "New"), eq(efforts.brandId, brandA))),
    );
    // The losing run's effort went with its failed link: none is left unlinked.
    expect(named).toHaveLength(1);
  });

  it("ends an effort when its whole connection goes quiet", async () => {
    // Nothing anywhere on the connection since the 20th, and it's now May.
    await discoverMeta({ through: "2026-05-01" });
    expect(await effortFor("new")).toMatchObject({ endsOn: "2026-03-19" });
  });

  it("keeps what it knew of earlier days when it reads only recent ones", async () => {
    await discoverMeta({ since: "2026-03-15" });
    // "new" has data only on the 19th; "running" still starts in January.
    const running = await inA(async (tx) => {
      const [l] = await tx.select().from(effortLinks).where(eq(effortLinks.externalId, "running"));
      return l;
    });
    expect(running).toMatchObject({ firstDay: "2026-01-15", lastDay: "2026-03-20" });
  });

  it("dates an effort linked across connections from all of them, whichever synced last", async () => {
    const promo = await effortFor("new");
    // A person merged the Klaviyo SMS campaign into the Meta campaign's effort.
    await inA((tx) =>
      tx
        .update(effortLinks)
        .set({ effortId: promo?.id ?? "" })
        .where(eq(effortLinks.externalId, "sms-1")),
    );
    const discoverKlaviyo = () =>
      inA((tx) =>
        discoverEfforts(
          tx,
          { workspaceId: A, brandId: brandA, id: klaviyo, provider: "klaviyo" },
          { through },
        ),
      );
    await discoverMeta();
    const afterMeta = await effortFor("new");
    await discoverKlaviyo();
    const afterKlaviyo = await effortFor("new");
    // Two links: the platform names aren't followed, and the dates span both, either way round.
    expect(afterMeta).toMatchObject({ name: "New", startsOn: "2026-03-10", endsOn: null });
    expect(afterKlaviyo).toMatchObject({ name: "New", startsOn: "2026-03-10", endsOn: null });
  });

  it("keeps a merged effort's name once it's down to one campaign", async () => {
    const promo = await effortFor("new");
    // The merge marked it; then its Meta campaign went with a removed connection.
    await inA(async (tx) => {
      await tx
        .update(efforts)
        .set({ merged: true })
        .where(eq(efforts.id, promo?.id ?? ""));
      await tx.delete(effortLinks).where(eq(effortLinks.externalId, "new"));
    });
    await inA((tx) =>
      discoverEfforts(
        tx,
        { workspaceId: A, brandId: brandA, id: klaviyo, provider: "klaviyo" },
        { through },
      ),
    );
    expect(await effortFor("sms-1")).toMatchObject({ id: promo?.id, name: "New" });
  });
});
