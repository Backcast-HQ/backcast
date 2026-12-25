// Attentive through the semantic layer (ADR 0055, 0058), for a brand with Attentive and Klaviyo:
// Attentive's texts feed the SMS metrics and its emails the email metrics, as its own source, never
// added into Klaviyo's; its delivery rate is refused, since a text's delivered is its sends there;
// and one workspace never reads another's. Every name and number is made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  emailCampaignDaily,
  emailFlowDaily,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, QueryError, querySourcedMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const attentiveA = randomUUID();
const klaviyoA = randomUUID();
const omnisendA = randomUUID();
const attentiveB = randomUUID();
const run = randomUUID();

const text = (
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
  recipients: 400,
  // Attentive's feed has no text delivery event: delivered is the sends.
  delivered: 400,
  bounced: 0,
  opens: 0,
  clicks: 30,
  unsubscribes: 2,
  conversionMetricId: "attentive_attributed_order",
  conversions: 3,
  conversionValue: "150.97",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("Attentive metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (workspaceId: string, brandId: string, metrics: string[]) =>
    c.tenant.withWorkspace(workspaceId, (tx: ScopedTx) =>
      querySourcedMetrics(tx, {
        brandId,
        metrics,
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-03-20T12:00:00Z"),
      } satisfies MetricQuery),
    );
  const totals = async (metrics: string[]) => (await query(A, brandA, metrics)).rows[0]?.values;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_attentive");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conns] of [
      [
        A,
        "alpha",
        brandA,
        [
          [attentiveA, "attentive"],
          [klaviyoA, "klaviyo"],
          [omnisendA, "omnisend"],
        ],
      ],
      [B, "bravo", brandB, [[attentiveB, "attentive"]]],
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
      await tx.insert(emailCampaignDaily).values([
        { ...text(A, attentiveA), campaignId: "9001" },
        // An Attentive email campaign: the email metrics' rows, never the SMS metrics'.
        {
          ...text(A, attentiveA, {
            sendChannel: "email",
            recipients: 300,
            delivered: 290,
            bounced: 10,
            opens: 120,
            clicks: 12,
            unsubscribes: 1,
            conversions: 1,
            conversionValue: "129.99",
          }),
          campaignId: "9002",
        },
        // Klaviyo's texts, its own source, with real deliveries.
        {
          ...text(A, klaviyoA, {
            delivered: 380,
            bounced: 20,
            conversionMetricId: "PlacedOrder",
          }),
          campaignId: "kl-c1",
        },
        // Omnisend's texts, with real deliveries too.
        {
          ...text(A, omnisendA, {
            recipients: 200,
            delivered: 190,
            bounced: 10,
            clicks: 19,
            conversionMetricId: "omnisend_attributed_order",
          }),
          campaignId: "os-c1",
        },
      ]);
      await tx.insert(emailFlowDaily).values({
        ...text(A, attentiveA, { date: "2026-03-04", recipients: 100, delivered: 100, clicks: 10 }),
        flowId: "9100",
      });
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx
        .insert(emailCampaignDaily)
        .values({ ...text(B, attentiveB, { recipients: 7, delivered: 7 }), campaignId: "9001" }),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads Attentive's texts, campaigns and journeys together, as its own source", async () => {
    expect(
      await totals([
        "sms_sent@attentive",
        "sms_delivered@attentive",
        "sms_clicks@attentive",
        "sms_unsubscribes@attentive",
        "sms_conversions@attentive",
        "sms_conversion_value@attentive",
        "sms_sent@klaviyo",
      ]),
    ).toEqual({
      "sms_sent@attentive": "500",
      "sms_delivered@attentive": "500",
      "sms_clicks@attentive": "40",
      "sms_unsubscribes@attentive": "4",
      "sms_conversions@attentive": "6",
      "sms_conversion_value@attentive": "301.94",
      "sms_sent@klaviyo": "400",
    });
  });

  it("reads Attentive's emails in the email metrics only", async () => {
    expect(
      await totals([
        "delivered@attentive",
        "email_clicks@attentive",
        "email_conversions@attentive",
      ]),
    ).toEqual({
      "delivered@attentive": "290",
      "email_clicks@attentive": "12",
      "email_conversions@attentive": "1",
    });
  });

  it("answers its click rate over texts sent, and refuses its delivery rate", async () => {
    const values = await totals(["sms_click_rate@attentive", "sms_delivery_rate@klaviyo"]);
    expect(Number(values?.["sms_click_rate@attentive"])).toBeCloseTo((40 / 500) * 100, 10);
    expect(Number(values?.["sms_delivery_rate@klaviyo"])).toBeCloseTo((380 / 400) * 100, 10);
    // Always 100% there, so never asked for (ADR 0058, item 2).
    const refused = await query(A, brandA, ["sms_delivery_rate@attentive"]).catch((e) => e);
    expect(refused).toBeInstanceOf(QueryError);
    expect(String(refused.message)).toMatch(/sms_delivery_rate has no source attentive/);
  });

  it("leaves Attentive out of a bare delivery rate, and only that rate", async () => {
    // The legacy bare-key read, over every source the brand has: Klaviyo, Omnisend and Attentive.
    const bare = await c.tenant.withWorkspace(A, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId: brandA,
        metrics: ["sms_delivery_rate", "sms_click_rate", "sms_delivered"],
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-03-20T12:00:00Z"),
      }),
    );
    const values = bare.rows[0]?.values;
    // Klaviyo's and Omnisend's delivered over their sent, never Attentive's 500 of 500.
    const withoutAttentive = ((380 + 190) / (400 + 200)) * 100;
    expect(Number(values?.["sms_delivery_rate"])).toBeCloseTo(withoutAttentive, 10);
    // With Attentive's rows it would be 1070 of 1100.
    expect(Number(values?.["sms_delivery_rate"])).not.toBeCloseTo((1070 / 1100) * 100, 5);
    // The same as the delivery rate read from those two sources' rows alone.
    const two = await c.tenant.withWorkspace(A, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId: brandA,
        metrics: ["sms_delivery_rate"],
        connectionIds: [klaviyoA, omnisendA],
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-03-20T12:00:00Z"),
      }),
    );
    expect(values?.["sms_delivery_rate"]).toBe(two.rows[0]?.values["sms_delivery_rate"]);
    // SMS delivered and the click rate still read Attentive's texts.
    expect(values?.["sms_delivered"]).toBe(String(500 + 380 + 190));
    expect(Number(values?.["sms_click_rate"])).toBeCloseTo(((40 + 30 + 19) / 1070) * 100, 10);
  });

  it("shows a workspace only its own texts", async () => {
    expect((await query(B, brandB, ["sms_delivered@attentive"])).rows[0]?.values).toEqual({
      "sms_delivered@attentive": "7",
    });
  });
});
