// Sourced metric keys (ADR 0042) against a real database: each source read on its own (a
// provider's accounts added, never two providers), sources cut at the same complete day, a source
// the brand lacks answering null, custom metrics by connection, the flag, and tenant isolation.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adConversionActionDaily,
  brands,
  connect,
  connections,
  customDaily,
  setPurchaseActions,
  syncState,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import type { QueryRequest } from "@backcast/core";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  queryMetrics,
  QueryError,
  querySourcedMetrics,
  runQuery,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const meta2 = randomUUID();
const sheet1 = randomUUID();
const sheet2 = randomUUID();
const metaB = randomUUID();
const sheetB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const spendRow = (
  workspaceId: string,
  connectionId: string,
  date: string,
  spend: string,
  clicks: number,
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId: `c-${connectionId.slice(0, 4)}`,
  sourceTz: tz,
  currency: "USD",
  impressions: clicks * 10,
  clicks,
  spend,
  runId: run,
});
const calls = (workspaceId: string, connectionId: string, date: string, value: string) => ({
  workspaceId,
  connectionId,
  date,
  dimsKey: "",
  metric: "calls",
  label: "Calls",
  sourceTz: tz,
  value,
  runId: run,
});

describe.runIf(adminUrl)("sourced metric keys, queried", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const sourced = (q: Partial<MetricQuery> & Pick<MetricQuery, "metrics">, workspace = A) =>
    c.tenant.withWorkspace(workspace, (tx) =>
      querySourcedMetrics(tx, {
        brandId: workspace === A ? brand : brandB,
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        ...q,
      }),
    );
  const request = (r: Partial<QueryRequest> & Pick<QueryRequest, "metrics">): QueryRequest => ({
    brand_id: brand,
    from: "2026-03-02",
    to: "2026-03-03",
    granularity: "total",
    ...r,
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_sources");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, ids] of [
      [
        A,
        brand,
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
          [meta2, "meta-ads"],
          [sheet1, "sheets"],
          [sheet2, "sheets"],
        ],
      ],
      [
        B,
        brandB,
        [
          [metaB, "meta-ads"],
          [sheetB, "sheets"],
        ],
      ],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        for (const table of [
          "wh.ad_campaign_daily",
          "wh.ad_conversion_action_daily",
          "wh.custom_daily",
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
      });
    }
    await inA(async (tx) => {
      await tx
        .insert(adCampaignDaily)
        .values([
          spendRow(A, google, "2026-03-02", "100", 50),
          spendRow(A, google, "2026-03-03", "50", 25),
          spendRow(A, meta, "2026-03-02", "60", 30),
          spendRow(A, meta, "2026-03-03", "20", 10),
          spendRow(A, meta2, "2026-03-02", "5", 1),
        ]);
      await tx.insert(adConversionActionDaily).values({
        workspaceId: A,
        connectionId: meta,
        date: "2026-03-02",
        campaignId: `c-${meta.slice(0, 4)}`,
        actionId: "omni_purchase",
        actionCategory: "PURCHASE",
        sourceTz: tz,
        currency: "USD",
        conversions: "2",
        conversionsValue: "170",
        runId: run,
      });
      await setPurchaseActions(tx, brand, [{ connectionId: meta, actionId: "omni_purchase" }]);
      await tx
        .insert(customDaily)
        .values([
          calls(A, sheet1, "2026-03-02", "3"),
          calls(A, sheet2, "2026-03-02", "4"),
          calls(A, sheet2, "2026-03-03", "1"),
        ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(adCampaignDaily).values(spendRow(B, metaB, "2026-03-02", "9", 3));
      await tx.insert(customDaily).values(calls(B, sheetB, "2026-03-02", "500"));
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("reads only the asked connections with connectionIds", async () => {
    const result = await inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: ["spend"],
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        connectionIds: [meta],
      }),
    );
    expect(result.rows[0]?.values).toEqual({ spend: "80" });
    const none = await inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: ["spend"],
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        connectionIds: [],
      }),
    );
    expect(none.rows[0]?.values).toEqual({ spend: null });
  });

  it("reads each source on its own, a provider's accounts added", async () => {
    const result = await sourced({
      metrics: ["spend@meta-ads", "spend@google-ads", "cost_per_click@meta-ads", "roas@meta-ads"],
    });
    // Meta's two accounts are one source; Google's spend is never added to it.
    expect(result.rows).toEqual([
      {
        from: "2026-03-02",
        to: "2026-03-03",
        values: {
          "spend@meta-ads": "85",
          "spend@google-ads": "150",
          // 85 over Meta's 41 clicks.
          "cost_per_click@meta-ads": "2.073170731707317073170731707317073",
          // Meta's chosen purchases over Meta's spend: both parts read Meta only.
          "roas@meta-ads": "2",
        },
      },
    ]);
    expect(result.completeThrough).toBe("2026-03-03");
    expect(result.warnings).toEqual([]);
    // The bare key still adds both, as before the flag.
    const bare = await inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        metrics: ["spend"],
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
      }),
    );
    expect(bare.rows[0]?.values).toEqual({ spend: "235" });
  });

  it("splits by platform, each source in its own group", async () => {
    const result = await sourced({
      metrics: ["spend@meta-ads", "spend@google-ads"],
      groupBy: "platform",
    });
    expect(result.rows.map((r) => [r.dimensions, r.values])).toEqual([
      [{ platform: "google-ads" }, { "spend@meta-ads": null, "spend@google-ads": "150" }],
      [{ platform: "meta-ads" }, { "spend@meta-ads": "85", "spend@google-ads": null }],
    ]);
  });

  it("splits each source by connection, every connection of it a row", async () => {
    const result = await sourced({
      metrics: ["spend@meta-ads", "spend@google-ads", "spend@tiktok-ads"],
      groupBy: "connection",
    });
    const rows = new Map(result.rows.map((r) => [r.dimensions?.connection, r.values]));
    expect(rows).toEqual(
      new Map([
        [google, { "spend@meta-ads": null, "spend@google-ads": "150", "spend@tiktok-ads": null }],
        [meta, { "spend@meta-ads": "80", "spend@google-ads": null, "spend@tiktok-ads": null }],
        [meta2, { "spend@meta-ads": "5", "spend@google-ads": null, "spend@tiktok-ads": null }],
      ]),
    );
    // Sorted by connection id, as any group is by its value.
    expect(result.rows.map((r) => r.dimensions?.connection)).toEqual([google, meta, meta2].sort());
    expect(result.sources).toEqual([
      {
        key: "meta-ads",
        connections: [meta, meta2]
          .map((id) => ({ id, name: `meta-ads ${id.slice(0, 4)}` }))
          .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
      },
      {
        key: "google-ads",
        connections: [{ id: google, name: `google-ads ${google.slice(0, 4)}` }],
      },
      { key: "tiktok-ads", connections: [] },
    ]);
    expect(result.warnings).toMatchObject([{ code: "unbound_metric", metric: "spend@tiktok-ads" }]);
    // A connection with no rows in range is no data in its row, not 0.
    const day = await sourced({
      metrics: ["spend@meta-ads"],
      groupBy: "connection",
      granularity: "day",
    });
    expect(
      day.rows
        .filter((r) => r.from === "2026-03-03")
        .map((r) => [r.dimensions?.connection, r.values["spend@meta-ads"]]),
    ).toEqual(
      [
        [meta, "20"],
        [meta2, null],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  it("filters a source to some of its connections", async () => {
    const result = await sourced({
      metrics: ["spend@meta-ads", "spend@google-ads"],
      filter: { dimension: "connection", values: [meta2] },
    });
    expect(result.rows[0]?.values).toEqual({ "spend@meta-ads": "5", "spend@google-ads": null });
    // Filtered out, not missing: no unbound warning.
    expect(result.warnings).toEqual([]);
    expect(result.sources.map((s) => s.connections.map((c) => c.id))).toEqual([[meta2], []]);
    await expect(
      sourced({ metrics: ["spend@meta-ads"], filter: { dimension: "connection", values: ["x"] } }),
    ).rejects.toBeInstanceOf(QueryError);
  });

  it("never splits or filters by another workspace's connections", async () => {
    // B's account named from A matches none of A's.
    const filtered = await sourced({
      metrics: ["spend@meta-ads"],
      filter: { dimension: "connection", values: [metaB] },
    });
    expect(filtered.rows[0]?.values).toEqual({ "spend@meta-ads": null });
    expect(filtered.sources).toEqual([{ key: "meta-ads", connections: [] }]);
    // B grouped by connection sees its own account only.
    const fromB = await sourced({ metrics: ["spend@meta-ads"], groupBy: "connection" }, B);
    expect(fromB.rows.map((r) => [r.dimensions, r.values])).toEqual([
      [{ connection: metaB }, { "spend@meta-ads": "9" }],
    ]);
  });

  it("names each source and its connections in meta, and warns on bare keys", async () => {
    const on = { now, sourcedMetrics: true };
    const answer = await inA((tx) =>
      runQuery(
        tx,
        request({ metrics: ["spend@google-ads", `custom.calls@${sheet2}`, "spend@tiktok-ads"] }),
        { ...on, sourceName: (p) => (p === "google-ads" ? "Google Ads" : undefined) },
      ),
    );
    expect(answer.meta.sources).toEqual([
      {
        key: "google-ads",
        name: "Google Ads",
        connections: [{ id: google, name: `google-ads ${google.slice(0, 4)}` }],
      },
      {
        key: sheet2,
        name: `sheets ${sheet2.slice(0, 4)}`,
        connections: [{ id: sheet2, name: `sheets ${sheet2.slice(0, 4)}` }],
      },
      // Without a name for it, the provider's key.
      { key: "tiktok-ads", name: "tiktok-ads", connections: [] },
    ]);
    // A sourced custom key lists its one connection.
    expect(answer.meta.custom_metrics).toEqual([
      {
        metric: `custom.calls@${sheet2}`,
        connections: [{ id: sheet2, name: `sheets ${sheet2.slice(0, 4)}`, header: "Calls" }],
      },
    ]);
    expect(answer.meta.warnings.map((w) => w.code)).not.toContain("source_required");

    // Bare keys, with the flag on: each says which sourced keys the brand has for it.
    const bare = await inA((tx) =>
      runQuery(tx, request({ metrics: ["spend", "custom.calls", "cost_per_lead"] }), on),
    );
    expect(bare.rows[0]?.values.spend).toBe("235");
    expect(bare.meta.sources).toBeUndefined();
    expect(bare.meta.warnings.filter((w) => w.code === "source_required")).toEqual([
      { code: "source_required", metric: "spend", sources: ["spend@google-ads", "spend@meta-ads"] },
      {
        code: "source_required",
        metric: "custom.calls",
        sources: [sheet1, sheet2]
          .sort((a, b) => a.localeCompare(b))
          .map((id) => `custom.calls@${id}`),
      },
      // Only a blend can answer it.
      { code: "source_required", metric: "cost_per_lead", sources: [] },
    ]);
    // Flag off: bare keys answer exactly as before.
    const off = await inA((tx) => runQuery(tx, request({ metrics: ["spend"] }), { now }));
    expect(off.meta.warnings).toEqual([]);
  });

  it("answers null for a source the brand has no connection of, never 0", async () => {
    const result = await sourced({ metrics: ["spend@tiktok-ads", "spend@meta-ads"] });
    expect(result.rows[0]?.values).toEqual({ "spend@tiktok-ads": null, "spend@meta-ads": "85" });
    expect(result.warnings).toEqual([
      {
        code: "unbound_metric",
        metric: "spend@tiktok-ads",
        input: "spend",
        reason: "the brand has no tiktok-ads connection in reports",
      },
    ]);
  });

  it("reads a custom metric per connection: two sheets are two sources", async () => {
    const result = await sourced({
      metrics: [`custom.calls@${sheet1}`, `custom.calls@${sheet2}`],
      granularity: "day",
    });
    expect(result.rows.map((r) => r.values)).toEqual([
      { [`custom.calls@${sheet1}`]: "3", [`custom.calls@${sheet2}`]: "4" },
      { [`custom.calls@${sheet1}`]: null, [`custom.calls@${sheet2}`]: "1" },
    ]);
    // Nothing is mixed, so nothing warns that it is.
    expect(result.warnings).toEqual([]);
    // An ad account isn't a sheet, so a custom metric can't be read from it.
    const notSheet = await sourced({ metrics: [`custom.calls@${meta}`] });
    expect(notSheet.rows[0]?.values).toEqual({ [`custom.calls@${meta}`]: null });
    expect(notSheet.warnings).toMatchObject([{ code: "unbound_metric" }]);
  });

  it("refuses keys with no source, or a source the metric doesn't have", async () => {
    for (const key of [
      "spend",
      "spend@shopify",
      "cost_per_lead@ga4",
      "nothing@meta-ads",
      "custom.calls@sheets",
    ]) {
      await expect(sourced({ metrics: [key] }), key).rejects.toBeInstanceOf(QueryError);
    }
  });

  it("keeps other workspaces' brands, accounts and sheets out", async () => {
    // A's brand id from B: no brand there.
    await expect(
      c.tenant.withWorkspace(B, (tx) =>
        querySourcedMetrics(tx, {
          brandId: brand,
          metrics: ["spend@meta-ads"],
          from: "2026-03-02",
          to: "2026-03-03",
          granularity: "total",
          now,
        }),
      ),
    ).rejects.toMatchObject({ reason: "not_found" });
    // B's sheet, named from A: not one of A's brand's connections.
    const fromA = await sourced({ metrics: [`custom.calls@${sheetB}`, "spend@meta-ads"] });
    expect(fromA.rows[0]?.values).toEqual({
      [`custom.calls@${sheetB}`]: null,
      "spend@meta-ads": "85",
    });
    // B reads only its own.
    const fromB = await sourced({ metrics: ["spend@meta-ads", `custom.calls@${sheetB}`] }, B);
    expect(fromB.rows[0]?.values).toEqual({
      "spend@meta-ads": "9",
      [`custom.calls@${sheetB}`]: "500",
    });
  });

  it("answers sourced keys through runQuery only with the flag on, and never mixed", async () => {
    const asked = request({ metrics: ["spend@meta-ads"], compare: "previous_period" });
    await expect(inA((tx) => runQuery(tx, asked, { now }))).rejects.toBeInstanceOf(QueryError);
    await expect(
      inA((tx) => runQuery(tx, asked, { now, sourcedMetrics: false })),
    ).rejects.toBeInstanceOf(QueryError);
    await expect(
      inA((tx) =>
        runQuery(tx, request({ metrics: ["spend@meta-ads", "spend"] }), {
          now,
          sourcedMetrics: true,
        }),
      ),
    ).rejects.toThrow(/every metric with its source/);
    // Bare keys answer as before, flag or not.
    const bare = await inA((tx) => runQuery(tx, request({ metrics: ["spend"] }), { now }));
    expect(bare.rows[0]?.values).toEqual({ spend: "235" });
    const on = await inA((tx) => runQuery(tx, asked, { now, sourcedMetrics: true }));
    expect(on.rows[0]?.values).toEqual({ "spend@meta-ads": "85" });
    // The period before has no rows: no data, not 0.
    expect(on.compare_rows?.[0]?.values).toEqual({ "spend@meta-ads": null });
  });

  it("cuts every source at the earliest complete day, so rows line up", async () => {
    await inA((tx) =>
      tx.insert(syncState).values({
        workspaceId: A,
        connectionId: meta,
        stream: "campaign_insights_daily",
        completeThrough: "2026-03-02",
      }),
    );
    try {
      const result = await sourced({
        metrics: ["spend@google-ads", "spend@meta-ads"],
        granularity: "day",
      });
      expect(result.completeThrough).toBe("2026-03-02");
      expect(result.periods).toEqual([{ from: "2026-03-02", to: "2026-03-02" }]);
      expect(result.rows).toEqual([
        {
          from: "2026-03-02",
          to: "2026-03-02",
          values: { "spend@google-ads": "100", "spend@meta-ads": "65" },
        },
      ]);
      expect(result.warnings).toEqual([
        {
          code: "sync_behind",
          connectionId: meta,
          stream: "campaign_insights_daily",
          completeThrough: "2026-03-02",
        },
      ]);
    } finally {
      await inA((tx) =>
        tx
          .delete(syncState)
          .where(and(eq(syncState.workspaceId, A), eq(syncState.connectionId, meta))),
      );
    }
  });
});
