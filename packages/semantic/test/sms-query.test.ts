// SMS through the semantic layer (ADR 0058), for a brand with Klaviyo and Omnisend: each source's
// SMS metrics read only its own `sms` rows, never email's or push's, email metrics never read a
// text, rates are ratios of sums, the email dimensions split SMS too, and one workspace never reads
// another's. Every name and number is made up.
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
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { querySourcedMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const klaviyoA = randomUUID();
const omnisendA = randomUUID();
const klaviyoB = randomUUID();
const run = randomUUID();

const send = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof emailCampaignDaily.$inferInsert> = {},
) => ({
  workspaceId,
  connectionId,
  date: "2026-03-03",
  sourceTz: "America/Denver",
  sendChannel: "sms",
  currency: "USD",
  recipients: 500,
  delivered: 480,
  bounced: 20,
  opens: 0,
  clicks: 48,
  unsubscribes: 4,
  conversionMetricId: "PlacedOrder",
  conversions: 6,
  conversionValue: "300.00",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("SMS metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (
    workspaceId: string,
    brandId: string,
    q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>,
  ) =>
    c.tenant.withWorkspace(workspaceId, (tx: ScopedTx) =>
      querySourcedMetrics(tx, {
        brandId,
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-03-20T12:00:00Z"),
        ...q,
      }),
    );
  const totals = async (metrics: string[]) => (await query(A, brandA, { metrics })).rows[0]?.values;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_sms");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conns] of [
      [
        A,
        "alpha",
        brandA,
        [
          [klaviyoA, "klaviyo"],
          [omnisendA, "omnisend"],
        ],
      ],
      [B, "bravo", brandB, [[klaviyoB, "klaviyo"]]],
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
        for (const [id, provider] of conns) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId: brand,
            provider,
            externalAccountId: `${slug}-${provider}`,
            name: `${slug} ${provider}`,
          });
        }
        for (const t of ["wh.email_campaign_daily", "wh.email_flow_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(emailCampaigns).values([
        { workspaceId: A, connectionId: klaviyoA, campaignId: "kl-c1", name: "Example sale" },
        { workspaceId: A, connectionId: omnisendA, campaignId: "os-c1", name: "Example drop" },
      ]);
      await tx.insert(emailFlows).values({
        workspaceId: A,
        connectionId: klaviyoA,
        flowId: "kl-f1",
        name: "Example abandoned cart",
      });
      await tx.insert(emailCampaignDaily).values([
        // One Klaviyo campaign sent as a text and as an email: the same name splits both.
        { ...send(A, klaviyoA), campaignId: "kl-c1" },
        {
          ...send(A, klaviyoA, {
            sendChannel: "email",
            recipients: 9000,
            delivered: 8900,
            opens: 4000,
            clicks: 400,
            conversions: 40,
            conversionValue: "4000.00",
          }),
          campaignId: "kl-c1",
        },
        // Omnisend's texts: its own source, never added into Klaviyo's.
        {
          ...send(A, omnisendA, {
            conversionMetricId: "omnisend_attributed_order",
            recipients: 200,
            delivered: 190,
            bounced: 10,
            clicks: 19,
            unsubscribes: 1,
            conversions: 2,
            conversionValue: "80.00",
          }),
          campaignId: "os-c1",
        },
      ]);
      await tx.insert(emailFlowDaily).values([
        {
          ...send(A, klaviyoA, {
            date: "2026-03-05",
            recipients: 100,
            delivered: 98,
            bounced: 2,
            clicks: 12,
            unsubscribes: 1,
            conversions: 3,
            conversionValue: "45.50",
          }),
          flowId: "kl-f1",
        },
        // Push stays unread.
        {
          ...send(A, klaviyoA, { date: "2026-03-05", sendChannel: "mobile_push", opens: 50 }),
          flowId: "kl-f1",
        },
      ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx
        .insert(emailCampaignDaily)
        .values({ ...send(B, klaviyoB, { delivered: 77 }), campaignId: "kl-c1" }),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads Klaviyo's texts, campaigns and flows together, and nothing else", async () => {
    expect(
      await totals([
        "sms_sent@klaviyo",
        "sms_delivered@klaviyo",
        "sms_failed@klaviyo",
        "sms_clicks@klaviyo",
        "sms_unsubscribes@klaviyo",
        "sms_conversions@klaviyo",
        "sms_conversion_value@klaviyo",
      ]),
    ).toEqual({
      "sms_sent@klaviyo": "600",
      "sms_delivered@klaviyo": "578",
      "sms_failed@klaviyo": "22",
      "sms_clicks@klaviyo": "60",
      "sms_unsubscribes@klaviyo": "5",
      "sms_conversions@klaviyo": "9",
      "sms_conversion_value@klaviyo": "345.5",
    });
    expect(await totals(["sms_delivered@omnisend", "sms_conversions@omnisend"])).toEqual({
      "sms_delivered@omnisend": "190",
      "sms_conversions@omnisend": "2",
    });
  });

  it("never adds a text into the email metrics", async () => {
    expect(
      await totals(["delivered@klaviyo", "email_clicks@klaviyo", "email_conversions@klaviyo"]),
    ).toEqual({
      "delivered@klaviyo": "8900",
      "email_clicks@klaviyo": "400",
      "email_conversions@klaviyo": "40",
    });
  });

  it("computes the rates from the period's sums", async () => {
    const values = await totals([
      "sms_click_rate@klaviyo",
      "sms_unsubscribe_rate@klaviyo",
      "sms_delivery_rate@klaviyo",
    ]);
    expect(Number(values?.["sms_click_rate@klaviyo"])).toBeCloseTo((60 / 578) * 100, 10);
    expect(Number(values?.["sms_unsubscribe_rate@klaviyo"])).toBeCloseTo((5 / 578) * 100, 10);
    expect(Number(values?.["sms_delivery_rate@klaviyo"])).toBeCloseTo((578 / 600) * 100, 10);
  });

  it("splits by the email dimensions, which cover SMS", async () => {
    const campaign = await query(A, brandA, {
      metrics: ["sms_clicks@klaviyo"],
      groupBy: "email.campaign",
    });
    expect(
      Object.fromEntries(
        campaign.rows.map((r) => [
          String(r.dimensions?.["email.campaign"] ?? null),
          r.values["sms_clicks@klaviyo"],
        ]),
      ),
    ).toEqual({ "Example sale": "48", null: "12" });
    const flow = await query(A, brandA, { metrics: ["sms_clicks@klaviyo"], groupBy: "email.flow" });
    expect(
      Object.fromEntries(
        flow.rows.map((r) => [
          String(r.dimensions?.["email.flow"] ?? null),
          r.values["sms_clicks@klaviyo"],
        ]),
      ),
    ).toEqual({ "Example abandoned cart": "12", null: "48" });
  });

  it("shows a workspace only its own texts", async () => {
    expect(
      (await query(B, brandB, { metrics: ["sms_delivered@klaviyo"] })).rows[0]?.values,
    ).toEqual({ "sms_delivered@klaviyo": "77" });
    const leaked = await c.tenant.withWorkspace(A, (tx) =>
      tx.select().from(emailCampaignDaily).where(eq(emailCampaignDaily.connectionId, klaviyoB)),
    );
    expect(leaked).toEqual([]);
  });
});
