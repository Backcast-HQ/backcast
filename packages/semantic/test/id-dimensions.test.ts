// The id dimensions (ADR 0043, step 2) against a real database: an ad platform's campaign id,
// Klaviyo's campaigns and flows by name and id, and Shopify's product id, each read from a column
// already landed, behind BACKCAST_LOOKUP_TABLES, and inside its own workspace.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  brands,
  connect,
  connections,
  emailCampaignDaily,
  emailCampaigns,
  emailFlowDaily,
  emailFlows,
  shopifySales,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const google = randomUUID();
const klaviyo = randomUUID();
const shop = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";
const day = "2026-03-02";

const send = (clicks: number) => ({
  workspaceId: A,
  connectionId: klaviyo,
  date: day,
  sourceTz: tz,
  sendChannel: "email",
  currency: "USD",
  recipients: 100,
  delivered: 100,
  bounced: 0,
  opens: 0,
  clicks,
  unsubscribes: 0,
  conversionMetricId: "placed_order",
  conversions: 0,
  conversionValue: "0",
  runId: run,
});

const sale = (saleId: string, productId: string | null, amount: string) => ({
  workspaceId: A,
  connectionId: shop,
  reportDate: day,
  saleId,
  orderId: "o1",
  happenedAt: new Date("2026-03-02T15:00:00Z"),
  reportTz: tz,
  currency: "USD",
  actionType: "order",
  lineType: "product",
  quantity: 1,
  totalAmount: amount,
  totalDiscountBeforeTaxes: "0",
  totalTax: "0",
  productId,
  runId: run,
});

describe.runIf(adminUrl)("the id dimensions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (q: Partial<MetricQuery> & Pick<MetricQuery, "metrics">, workspace = A) =>
    c.tenant.withWorkspace(workspace, (tx: ScopedTx) =>
      queryMetrics(tx, { brandId: brand, from: day, to: day, granularity: "total", now, ...q }),
    );
  const split = (rows: readonly { dimensions?: Record<string, string | null> }[], key: string) =>
    rows.map((r) => r.dimensions?.[key]);

  beforeEach(() => void vi.stubEnv("BACKCAST_LOOKUP_TABLES", "on"));
  afterEach(() => void vi.unstubAllEnvs());

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_id_dimensions");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withWorkspace(A, async (tx) => {
      for (const table of [
        "wh.ad_campaign_daily",
        "wh.email_campaign_daily",
        "wh.email_flow_daily",
        "wh.shopify_sales",
      ]) {
        await tx.execute(
          sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
        );
      }
      await tx.insert(workspaces).values({ id: A, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "one",
        reportingTimeZone: tz,
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(
        [
          [google, "google-ads"],
          [klaviyo, "klaviyo"],
          [shop, "shopify"],
        ].map(([id = "", provider = ""]) => ({
          workspaceId: A,
          id,
          brandId: brand,
          provider,
          externalAccountId: id,
          name: provider,
        })),
      );
      // Two campaigns with one name: by name they're one row, by id two.
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: google, campaignId: "111", name: "Brand" },
        { workspaceId: A, connectionId: google, campaignId: "222", name: "Brand" },
      ]);
      await tx.insert(adCampaignDaily).values(
        [
          ["111", "10"],
          ["222", "30"],
        ].map(([campaignId = "", spend = "0"]) => ({
          workspaceId: A,
          connectionId: google,
          date: day,
          campaignId,
          sourceTz: tz,
          currency: "USD",
          impressions: 100,
          clicks: 1,
          spend,
          runId: run,
        })),
      );
      await tx
        .insert(emailCampaigns)
        .values({ workspaceId: A, connectionId: klaviyo, campaignId: "c1", name: "Spring sale" });
      await tx
        .insert(emailFlows)
        .values({ workspaceId: A, connectionId: klaviyo, flowId: "f1", name: "Welcome" });
      await tx.insert(emailCampaignDaily).values({ ...send(7), campaignId: "c1" });
      await tx.insert(emailFlowDaily).values({ ...send(3), flowId: "f1" });
      await tx
        .insert(shopifySales)
        .values([sale("s1", "8001", "40"), sale("s2", "8002", "12"), sale("s3", null, "5")]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(workspaces).values({ id: B, name: "bravo", slug: "bravo" }),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("splits ad metrics by campaign id where the name would join them", async () => {
    const byId = await query({ metrics: ["spend"], groupBy: "campaign_id" });
    expect(byId.rows.map((r) => [r.dimensions?.campaign_id, r.values.spend])).toEqual([
      ["111", "10"],
      ["222", "30"],
    ]);
    const byName = await query({ metrics: ["spend"], groupBy: "campaign_name" });
    expect(split(byName.rows, "campaign_name")).toEqual(["Brand"]);
  });

  it("splits email by campaign and by flow, each one's sends (not set) by the other", async () => {
    const byCampaign = await query({ metrics: ["email_clicks"], groupBy: "email.campaign" });
    expect(byCampaign.warnings).toEqual([]);
    expect(
      byCampaign.rows.map((r) => [r.dimensions?.["email.campaign"], r.values.email_clicks]),
    ).toEqual([
      ["Spring sale", "7"],
      [null, "3"],
    ]);
    const byFlow = await query({ metrics: ["email_clicks"], groupBy: "email.flow_id" });
    expect(
      byFlow.rows.map((r) => [r.dimensions?.["email.flow_id"], r.values.email_clicks]),
    ).toEqual([
      ["f1", "3"],
      [null, "7"],
    ]);
    const one = await query({
      metrics: ["email_clicks"],
      filter: { dimension: "email.campaign_id", values: ["c1"] },
    });
    expect(one.rows.map((r) => r.values.email_clicks)).toEqual(["7"]);
  });

  it("splits sales by product id, and nothing else by it", async () => {
    const result = await query({ metrics: ["revenue", "spend"], groupBy: "product.id" });
    expect(result.rows.map((r) => [r.dimensions?.["product.id"], r.values.revenue])).toEqual([
      ["8001", "40"],
      ["8002", "12"],
      [null, "5"],
    ]);
    expect(result.rows.every((r) => r.values.spend === null)).toBe(true);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({
        code: "not_by_dimension",
        metric: "spend",
        dimension: "product.id",
      }),
    );
  });

  it("waits for lookup tables", async () => {
    vi.stubEnv("BACKCAST_LOOKUP_TABLES", "off");
    await expect(query({ metrics: ["spend"], groupBy: "campaign_id" })).rejects.toThrow(
      /campaign_id isn't available on this install yet/,
    );
  });

  it("keeps another workspace out", async () => {
    for (const groupBy of ["campaign_id", "email.campaign", "product.id"]) {
      await expect(query({ metrics: ["spend"], groupBy }, B)).rejects.toThrow(/not found/);
    }
  });
});
