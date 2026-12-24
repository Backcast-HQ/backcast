// Omnisend through the semantic layer, for a brand with Klaviyo too: each source's email metrics
// read only its own rows (ADR 0042), Omnisend's attributed orders are its email conversions, SMS
// and push stay out of the email metrics, rates are ratios of sums, campaigns and automations split
// by name, and one workspace never reads another's. Every name and number is made up.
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
const omnisendA = randomUUID();
const klaviyoA = randomUUID();
const omnisendB = randomUUID();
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
  sendChannel: "email",
  currency: "USD",
  recipients: 1000,
  delivered: 980,
  bounced: 20,
  opens: 490,
  clicks: 49,
  unsubscribes: 2,
  conversionMetricId: "omnisend_attributed_order",
  conversions: 5,
  conversionValue: "250.00",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("Omnisend's email metrics", () => {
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
    db = await migratedDatabase("backcast_semantic_omnisend");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conns] of [
      [
        A,
        "alpha",
        brandA,
        [
          [omnisendA, "omnisend"],
          [klaviyoA, "klaviyo"],
        ],
      ],
      [B, "bravo", brandB, [[omnisendB, "omnisend"]]],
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
        {
          workspaceId: A,
          connectionId: omnisendA,
          campaignId: "os-c1",
          name: "Example newsletter",
        },
        { workspaceId: A, connectionId: klaviyoA, campaignId: "kl-c1", name: "Klaviyo promo" },
      ]);
      await tx.insert(emailFlows).values({
        workspaceId: A,
        connectionId: omnisendA,
        flowId: "os-a1",
        name: "Example welcome series",
      });
      await tx.insert(emailCampaignDaily).values([
        { ...send(A, omnisendA), campaignId: "os-c1" },
        // A text: stored, but never in the email metrics.
        {
          ...send(A, omnisendA, { sendChannel: "sms", opens: 0, conversions: 9 }),
          campaignId: "os-c1",
        },
        // Klaviyo's: its own source, never added into Omnisend's.
        {
          ...send(A, klaviyoA, {
            conversionMetricId: "PlacedOrder",
            delivered: 7000,
            opens: 100,
            conversions: 70,
            conversionValue: "7000.00",
          }),
          campaignId: "kl-c1",
        },
      ]);
      await tx.insert(emailFlowDaily).values([
        {
          ...send(A, omnisendA, {
            date: "2026-03-05",
            recipients: 100,
            delivered: 98,
            bounced: 2,
            opens: 10,
            clicks: 1,
            unsubscribes: 0,
            conversions: 1,
            conversionValue: "40.50",
          }),
          flowId: "os-a1",
        },
        {
          ...send(A, omnisendA, { date: "2026-03-05", sendChannel: "mobile_push", opens: 0 }),
          flowId: "os-a1",
        },
      ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx
        .insert(emailCampaignDaily)
        .values({ ...send(B, omnisendB, { delivered: 99 }), campaignId: "os-c1" }),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads Omnisend's email sends, campaigns and automations together, and no one else's", async () => {
    expect(
      await totals([
        "email_recipients@omnisend",
        "delivered@omnisend",
        "email_bounces@omnisend",
        "opens@omnisend",
        "email_clicks@omnisend",
        "unsubscribes@omnisend",
      ]),
    ).toEqual({
      "email_recipients@omnisend": "1100",
      "delivered@omnisend": "1078",
      "email_bounces@omnisend": "22",
      "opens@omnisend": "500",
      "email_clicks@omnisend": "50",
      "unsubscribes@omnisend": "2",
    });
    expect(await totals(["delivered@klaviyo"])).toEqual({ "delivered@klaviyo": "7000" });
  });

  it("counts Omnisend's attributed orders as its email conversions", async () => {
    expect(await totals(["email_conversions@omnisend", "email_conversion_value@omnisend"])).toEqual(
      {
        "email_conversions@omnisend": "6",
        "email_conversion_value@omnisend": "290.5",
      },
    );
  });

  it("computes the rates from the period's sums", async () => {
    const values = await totals(["open_rate@omnisend", "click_rate@omnisend"]);
    expect(Number(values?.["open_rate@omnisend"])).toBeCloseTo((500 / 1078) * 100, 10);
    expect(Number(values?.["click_rate@omnisend"])).toBeCloseTo((50 / 1078) * 100, 10);
  });

  it("splits by campaign and by automation name", async () => {
    const campaign = await query(A, brandA, {
      metrics: ["delivered@omnisend"],
      groupBy: "email.campaign",
    });
    expect(
      Object.fromEntries(
        campaign.rows.map((r) => [
          String(r.dimensions?.["email.campaign"] ?? null),
          r.values["delivered@omnisend"],
        ]),
      ),
    ).toEqual({ "Example newsletter": "980", null: "98" });
    const flow = await query(A, brandA, { metrics: ["delivered@omnisend"], groupBy: "email.flow" });
    expect(
      Object.fromEntries(
        flow.rows.map((r) => [
          String(r.dimensions?.["email.flow"] ?? null),
          r.values["delivered@omnisend"],
        ]),
      ),
    ).toEqual({ "Example welcome series": "98", null: "980" });
  });

  it("shows a workspace only its own sends", async () => {
    expect((await query(B, brandB, { metrics: ["delivered@omnisend"] })).rows[0]?.values).toEqual({
      "delivered@omnisend": "99",
    });
    const leaked = await c.tenant.withWorkspace(A, (tx) =>
      tx.select().from(emailCampaignDaily).where(eq(emailCampaignDaily.connectionId, omnisendB)),
    );
    expect(leaked).toEqual([]);
  });
});
