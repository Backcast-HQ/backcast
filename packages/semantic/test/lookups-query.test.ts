// Lookups in queries (ADR 0043, step 4) against a real database: a lookup on Meta's campaign ids
// names its own source's rows, answers null for another source's, leaves another platform out of
// a bare key's total with a warning naming it, splits a blend only where every part can, and says
// what it used in `meta.lookups`. Behind BACKCAST_LOOKUP_TABLES, inside its own workspace.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adReach,
  adCampaigns,
  brands,
  connect,
  connections,
  createBlend,
  createField,
  createLookup,
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkBlend,
  queryBlendedMetrics,
  queryMetrics,
  runQuery,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const metaB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";
const day = "2026-03-02";

const spendRow = (
  workspaceId: string,
  connectionId: string,
  campaignId: string,
  spend: string,
) => ({
  workspaceId,
  connectionId,
  date: day,
  campaignId,
  sourceTz: tz,
  currency: "USD",
  impressions: 100,
  clicks: 1,
  spend,
  runId: run,
});

describe.runIf(adminUrl)("lookups, queried", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery> & Pick<MetricQuery, "metrics">, workspace = A) =>
    c.tenant.withWorkspace(workspace, (tx: ScopedTx) =>
      queryMetrics(tx, { brandId: brand, from: day, to: day, granularity: "total", now, ...q }),
    );
  const named = (rows: readonly { dimensions?: Record<string, string | null> }[], key: string) =>
    rows.map((r) => r.dimensions?.[key]);

  beforeEach(() => void vi.stubEnv("BACKCAST_LOOKUP_TABLES", "on"));
  afterEach(() => void vi.unstubAllEnvs());

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_lookups");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "a@example.com" }),
    );
    for (const [ws, b, accounts] of [
      [
        A,
        brand,
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
        ],
      ],
      [B, brandB, [[metaB, "meta-ads"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.execute(
          sql`select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')`,
        );
        await tx.execute(
          sql`select ensure_month_partitions('wh.ad_reach'::regclass, '2026-03-01', '2026-03-31')`,
        );
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        if (ws === A)
          await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "admin" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          accounts.map(([id, provider]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider,
            externalAccountId: id,
            name: provider,
            accountTimeZone: tz,
          })),
        );
      });
    }
    await inA(async (tx) => {
      await tx.insert(adCampaigns).values([
        { workspaceId: A, connectionId: meta, campaignId: "m1", name: "Spring" },
        { workspaceId: A, connectionId: meta, campaignId: "m2", name: "Spring" },
        { workspaceId: A, connectionId: meta, campaignId: "m3", name: "Summer" },
        { workspaceId: A, connectionId: google, campaignId: "m1", name: "Brand search" },
      ]);
      await tx
        .insert(adCampaignDaily)
        .values([
          spendRow(A, meta, "m1", "10"),
          spendRow(A, meta, "m2", "20"),
          spendRow(A, meta, "m3", "5"),
          spendRow(A, google, "m1", "40"),
        ]);
      // Reach is stored per week (ADR 0035), on both platforms.
      const reach = (connectionId: string, campaignId: string, n: number) => ({
        workspaceId: A,
        connectionId,
        period: "week" as const,
        date: day,
        campaignId,
        sourceTz: tz,
        reach: n,
        impressions: n * 2,
        runId: run,
      });
      await tx.insert(adReach).values([reach(meta, "m1", 700), reach(google, "m1", 300)]);
      await createLookup(
        tx,
        A,
        brand,
        {
          key: "meta_campaign",
          label: "Meta campaign",
          source: "meta-ads",
          dimension: "campaign_id",
          fallback: { kind: "raw" },
        },
        [
          { key: "m1", value: "Prospecting" },
          { key: "M2 ", value: "Retargeting" },
        ],
        null,
      );
      // Reach is stored per campaign, so a lookup on Meta's campaign names splits it.
      await createLookup(
        tx,
        A,
        brand,
        {
          key: "meta_name",
          label: "Meta campaign name",
          source: "meta-ads",
          dimension: "campaign_name",
          fallback: { kind: "raw" },
        },
        [{ key: "spring", value: "Spring push" }],
        null,
      );
      // A field over the lookup applies to the lookup's source only.
      await createField(tx, A, brand, {
        key: "funnel",
        label: "Funnel",
        rules: [
          {
            when: [{ field: "meta_campaign", op: "is", value: "Prospecting" }],
            then: { value: "Top" },
          },
        ],
        fallback: { value: "Rest" },
      });
      await createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brand,
          userId: user,
          blend: {
            key: "ad_spend",
            label: "Ad spend",
            direction: "neutral",
            definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
          },
        },
        checkBlend,
      );
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(adCampaignDaily).values(spendRow(B, metaB, "m1", "99")),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("names its own source's values, keeping the raw value it has no name for", async () => {
    const result = await query({
      metrics: ["spend"],
      groupBy: "meta_campaign",
      connectionIds: [meta],
    });
    expect(result.warnings).toEqual([]);
    expect(result.rows.map((r) => [r.dimensions?.meta_campaign, r.values.spend])).toEqual([
      ["m3", "5"],
      ["Prospecting", "10"],
      ["Retargeting", "20"],
    ]);
    expect(result.lookups).toEqual([
      expect.objectContaining({
        key: "meta_campaign",
        label: "Meta campaign",
        source: "meta-ads",
        dimension: "campaign_id",
        fallback: "raw",
        entries: 2,
        unnamed: ["m3"],
      }),
    ]);
  });

  it("filters by a name", async () => {
    const result = await query({
      metrics: ["spend"],
      filter: { dimension: "meta_campaign", values: ["Retargeting", "m3"] },
      connectionIds: [meta],
    });
    expect(result.rows.map((r) => r.values.spend)).toEqual(["25"]);
  });

  it("answers null for another source, never its total", async () => {
    const result = await query({
      metrics: ["spend"],
      groupBy: "meta_campaign",
      connectionIds: [google],
    });
    expect(result.rows.every((r) => r.values.spend === null)).toBe(true);
    expect(result.warnings).toEqual([
      { code: "not_by_dimension", metric: "spend", input: "spend", dimension: "meta_campaign" },
    ]);
  });

  it("leaves another platform out of a bare key, naming it", async () => {
    const result = await query({ metrics: ["spend"], groupBy: "meta_campaign" });
    expect(named(result.rows, "meta_campaign")).toEqual(["m3", "Prospecting", "Retargeting"]);
    expect(result.rows.map((r) => r.values.spend)).toEqual(["5", "10", "20"]);
    expect(result.warnings).toEqual([
      {
        code: "not_by_dimension",
        metric: "spend",
        input: "spend",
        dimension: "meta_campaign",
        platform: "google-ads",
      },
    ]);
  });

  it("applies a field over a lookup to the lookup's source only", async () => {
    const own = await query({ metrics: ["spend"], groupBy: "funnel", connectionIds: [meta] });
    expect(own.rows.map((r) => [r.dimensions?.funnel, r.values.spend])).toEqual([
      ["Rest", "25"],
      ["Top", "10"],
    ]);
    expect(own.lookups?.map((l) => l.key)).toEqual(["meta_campaign"]);
    const other = await query({ metrics: ["spend"], groupBy: "funnel", connectionIds: [google] });
    expect(other.rows.every((r) => r.values.spend === null)).toBe(true);
  });

  it("treats a stored-period metric the same: its own source only, others named", async () => {
    const week = { from: day, to: "2026-03-08", granularity: "week" as const };
    const bare = await query({ metrics: ["reach"], groupBy: "meta_name", ...week });
    expect(bare.rows.map((r) => [r.dimensions?.meta_name, r.values.reach])).toEqual([
      ["Spring push", "700"],
    ]);
    expect(bare.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "reach",
      input: "reach",
      dimension: "meta_name",
      platform: "google-ads",
    });
    const other = await query({
      metrics: ["reach"],
      groupBy: "meta_name",
      connectionIds: [google],
      ...week,
    });
    expect(other.rows.every((r) => r.values.reach === null)).toBe(true);
    expect(other.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "reach",
      input: "reach",
      dimension: "meta_name",
    });
    // Its rows carry no campaign id: a lookup of ids keeping the raw value has nothing to group by.
    const byId = await query({
      metrics: ["reach"],
      groupBy: "meta_campaign",
      connectionIds: [meta],
      ...week,
    });
    expect(byId.rows.every((r) => r.values.reach === null)).toBe(true);
    expect(byId.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "reach",
      input: "reach",
      dimension: "meta_campaign",
    });
  });

  it("splits a blend only where every part can", async () => {
    const result = await inA((tx) =>
      queryBlendedMetrics(tx, {
        brandId: brand,
        metrics: ["blend.ad_spend"],
        from: day,
        to: day,
        granularity: "total",
        now,
        groupBy: "meta_campaign",
      }),
    );
    expect(result.rows.every((r) => r.values["blend.ad_spend"] === null)).toBe(true);
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", dimension: "meta_campaign" }),
    );
  });

  it("says what it used in meta.lookups", async () => {
    const answer = await inA((tx) =>
      runQuery(
        tx,
        {
          brand_id: brand,
          metrics: ["spend@meta-ads"],
          from: day,
          to: day,
          granularity: "total",
          group_by: "meta_campaign",
        },
        { now, sourcedMetrics: true },
      ),
    );
    expect(answer.meta.lookups).toEqual([
      {
        key: "meta_campaign",
        label: "Meta campaign",
        source: "meta-ads",
        dimension: "campaign_id",
        fallback: "raw",
        entries: 2,
        updated_at: expect.any(String),
        unnamed: ["m3"],
      },
    ]);
    const plain = await inA((tx) =>
      runQuery(
        tx,
        {
          brand_id: brand,
          metrics: ["spend@meta-ads"],
          from: day,
          to: day,
          granularity: "total",
          group_by: "campaign_name",
        },
        { now, sourcedMetrics: true },
      ),
    );
    expect(plain.meta.lookups).toBeUndefined();
  });

  it("waits for lookup tables", async () => {
    vi.stubEnv("BACKCAST_LOOKUP_TABLES", "off");
    await expect(query({ metrics: ["spend"], groupBy: "meta_campaign" })).rejects.toThrow(
      /not one of the brand's custom dimensions/,
    );
  });

  it("keeps another workspace out", async () => {
    await expect(query({ metrics: ["spend"], groupBy: "meta_campaign" }, B)).rejects.toThrow(
      /not found/,
    );
    const own = c.tenant.withWorkspace(B, (tx) =>
      queryMetrics(tx, {
        brandId: brandB,
        metrics: ["spend"],
        from: day,
        to: day,
        granularity: "total",
        now,
        groupBy: "meta_campaign",
      }),
    );
    await expect(own).rejects.toThrow(/not one of the brand's custom dimensions/);
  });
});
