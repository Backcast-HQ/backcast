// Metrics for efforts (ADR 0011, 0042) against a real database: only the linked campaigns, sends
// and flows count; links on one platform read that source, links on several are the effort's
// blend with a part per platform; store-wide metrics can't be cut to an effort; and tenant
// isolation of the new query path.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createBlend,
  effortLinks,
  efforts,
  emailCampaignDaily,
  emailFlowDaily,
  memberships,
  users,
  workspaces,
  type Connection,
  type EffortObjectType,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkBlend,
  queryEffortMetrics,
  QueryError,
  queryMetrics,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const klaviyo = randomUUID();
const metaB = randomUUID();
// Efforts: across Google and Meta; Meta only; Klaviyo sends and a flow; none linked; workspace B's.
const across = randomUUID();
const metaOnly = randomUUID();
const email = randomUUID();
const empty = randomUUID();
const effortB = randomUUID();
const run = randomUUID();
const userA = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const ad = (
  workspaceId: string,
  connectionId: string,
  campaignId: string,
  date: string,
  spend: string,
  clicks: number,
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId,
  sourceTz: tz,
  currency: "USD",
  impressions: clicks * 10,
  clicks,
  spend,
  runId: run,
});
const send = (date: string, delivered: number, opens: number) => ({
  workspaceId: A,
  connectionId: klaviyo,
  date,
  sourceTz: tz,
  sendChannel: "email",
  currency: "USD",
  recipients: delivered,
  delivered,
  bounced: 0,
  opens,
  clicks: 0,
  unsubscribes: 0,
  conversionMetricId: "placed-order",
  conversions: 0,
  conversionValue: "0",
  runId: run,
});

describe.runIf(adminUrl)("metrics for efforts, queried", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const forEffort = (
    effortIds: string[],
    q: Partial<MetricQuery> & Pick<MetricQuery, "metrics">,
    workspace = A,
  ) =>
    c.tenant.withWorkspace(workspace, (tx) =>
      queryEffortMetrics(tx, {
        brandId: workspace === A ? brand : brandB,
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        effortIds,
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_efforts");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(userA, (tx) =>
      tx.insert(users).values({ id: userA, email: "a@example.com" }),
    );
    const link = (
      ws: string,
      b: string,
      effortId: string,
      connectionId: string,
      objectType: EffortObjectType,
      externalId: string,
    ) => ({ workspaceId: ws, brandId: b, effortId, connectionId, objectType, externalId });
    for (const [ws, b, ids, effortIds] of [
      [
        A,
        brand,
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
          [klaviyo, "klaviyo"],
        ],
        [across, metaOnly, email, empty],
      ],
      [B, brandB, [[metaB, "meta-ads"]], [effortB]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        for (const table of [
          "wh.ad_campaign_daily",
          "wh.email_campaign_daily",
          "wh.email_flow_daily",
        ]) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          ids.map(([id, provider]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider,
            externalAccountId: id,
            name: `${provider} ${id.slice(0, 4)}`,
            accountTimeZone: tz,
          })),
        );
        await tx.insert(efforts).values(
          effortIds.map((id) => ({
            workspaceId: ws,
            id,
            brandId: b,
            name: `effort ${id.slice(0, 4)}`,
            channel: "paid_social" as const,
            origin: "manual" as const,
          })),
        );
      });
    }
    await inA(async (tx) => {
      await tx.insert(memberships).values({ workspaceId: A, userId: userA, role: "admin" });
      await createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brand,
          userId: userA,
          blend: {
            key: "paid",
            label: "Paid spend",
            direction: "down",
            definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
          },
        },
        checkBlend,
      );
      await tx.insert(adCampaignDaily).values([
        ad(A, google, "g1", "2026-03-02", "100", 50),
        ad(A, google, "g1", "2026-03-03", "50", 25),
        // Not linked to any effort: never counted.
        ad(A, google, "g2", "2026-03-02", "1000", 500),
        ad(A, meta, "m1", "2026-03-02", "60", 30),
        ad(A, meta, "m2", "2026-03-02", "7", 7),
        // Meta reported March 3 for m1 only: the Meta-only effort's m2 reads 0 that day.
        ad(A, meta, "m1", "2026-03-03", "20", 10),
      ]);
      await tx.insert(emailCampaignDaily).values([
        { ...send("2026-03-02", 100, 40), campaignId: "k1" },
        { ...send("2026-03-02", 900, 900), campaignId: "k2" },
      ]);
      await tx.insert(emailFlowDaily).values({ ...send("2026-03-03", 50, 5), flowId: "f1" });
      await tx
        .insert(effortLinks)
        .values([
          link(A, brand, across, google, "ad_campaign", "g1"),
          link(A, brand, across, meta, "ad_campaign", "m1"),
          link(A, brand, metaOnly, meta, "ad_campaign", "m2"),
          link(A, brand, email, klaviyo, "email_campaign", "k1"),
          link(A, brand, email, klaviyo, "email_flow", "f1"),
        ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(adCampaignDaily).values(ad(B, metaB, "m1", "2026-03-02", "9", 3));
      await tx.insert(effortLinks).values(link(B, brandB, effortB, metaB, "ad_campaign", "m1"));
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads one source cut to the effort's campaigns", async () => {
    const result = await forEffort([across], { metrics: ["spend@google-ads", "spend@meta-ads"] });
    expect(result.rows[0]?.values).toEqual({ "spend@google-ads": "150", "spend@meta-ads": "80" });
    expect(result.providers).toEqual(["google-ads", "meta-ads"]);
  });

  it("reads an effort on several platforms as its blend, with a part per platform", async () => {
    const result = await forEffort([across], { metrics: ["spend", "clicks", "ctr"] });
    const row = result.rows[0];
    expect(row?.values).toEqual({ spend: "230", clicks: "115", ctr: "10" });
    expect(row?.parts?.spend).toEqual({ "spend@google-ads": "150", "spend@meta-ads": "80" });
    expect(row?.parts?.ctr).toEqual({ "ctr@google-ads": "10", "ctr@meta-ads": "10" });
    expect(result.effortBlends.find((b) => b.metric === "ctr")?.definition).toEqual({
      kind: "ratio",
      numerator: ["clicks@google-ads", "clicks@meta-ads"],
      denominator: ["impressions@google-ads", "impressions@meta-ads"],
      multiplier: 100,
    });
  });

  it("reads an effort on one platform as that source", async () => {
    const result = await forEffort([metaOnly], { metrics: ["spend"], granularity: "day" });
    expect(result.rows.map((r) => [r.from, r.values.spend, r.parts?.spend])).toEqual([
      ["2026-03-02", "7", { "spend@meta-ads": "7" }],
      // Meta reported the day, with no rows for m2: 0, not missing.
      ["2026-03-03", "0", { "spend@meta-ads": "0" }],
    ]);
    expect(result.effortBlends[0]?.definition).toEqual({
      kind: "sum",
      parts: ["spend@meta-ads"],
    });
  });

  it("reads a team's blend with its parts cut to the effort's links", async () => {
    const result = await forEffort([across], { metrics: ["blend.paid"] });
    expect(result.rows[0]?.values).toEqual({ "blend.paid": "230" });
    expect(result.rows[0]?.parts?.["blend.paid"]).toEqual({
      "spend@google-ads": "150",
      "spend@meta-ads": "80",
    });
  });

  it("reads Klaviyo's linked campaigns and flows", async () => {
    const result = await forEffort([email], { metrics: ["delivered", "open_rate"] });
    expect(result.rows[0]?.values).toEqual({ delivered: "150", open_rate: "30" });
  });

  it("adds several efforts' links, as an engagement reading its efforts does", async () => {
    const result = await forEffort([across, metaOnly], { metrics: ["spend@meta-ads"] });
    expect(result.rows[0]?.values).toEqual({ "spend@meta-ads": "87" });
  });

  it("can't cut a store-wide metric to an effort", async () => {
    const bare = await forEffort([across], { metrics: ["sessions"] });
    expect(bare.rows.every((r) => r.values.sessions === undefined)).toBe(true);
    expect(bare.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "sessions",
      input: "sessions",
      dimension: "effort",
    });
    const sourced = await forEffort([across], { metrics: ["spend@google-ads", "revenue@shopify"] });
    expect(sourced.rows[0]?.values["revenue@shopify"]).toBeNull();
    expect(sourced.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", dimension: "effort" }),
    );
  });

  it("answers null for a source the effort's links aren't on", async () => {
    const result = await forEffort([metaOnly], { metrics: ["spend@google-ads", "spend@meta-ads"] });
    expect(result.rows[0]?.values["spend@google-ads"]).toBeNull();
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "unbound_metric", metric: "spend@google-ads" }),
    );
  });

  it("reads nothing for an effort with no links", async () => {
    const result = await forEffort([empty], { metrics: ["spend"] });
    expect(result.rows.every((r) => r.values.spend === null)).toBe(true);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "unbound_metric", metric: "spend" }),
    );
  });

  it("refuses an effort that isn't the brand's", async () => {
    await expect(forEffort([randomUUID()], { metrics: ["spend"] })).rejects.toMatchObject({
      reason: "not_found",
    });
    await expect(forEffort(["nope"], { metrics: ["spend"] })).rejects.toBeInstanceOf(QueryError);
  });

  it("keeps each workspace's efforts to itself", async () => {
    // Workspace B's effort, asked for in A: RLS hides it, so it isn't found.
    await expect(forEffort([effortB], { metrics: ["spend"] })).rejects.toMatchObject({
      reason: "not_found",
    });
    // A's effort, asked for in B: the same.
    await expect(forEffort([across], { metrics: ["spend"] }, B)).rejects.toMatchObject({
      reason: "not_found",
    });
    // B reads only its own rows, even where A's campaign ids are the same.
    const own = await forEffort([effortB], { metrics: ["spend"] }, B);
    expect(own.rows[0]?.values.spend).toBe("9");
    // A scope naming B's connection reads nothing in A.
    const leaked = await inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: ["spend"],
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        effort: { links: [{ connectionId: metaB, objectType: "ad_campaign", externalId: "m1" }] },
      }),
    );
    expect(leaked.rows.every((r) => r.values.spend === null)).toBe(true);
  });
});
