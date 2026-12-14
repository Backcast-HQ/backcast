// Custom metrics (ADR 0015) through queryMetrics: sums over a brand's sheets in reports, no data
// where no sheet has a value, a sheet that hasn't synced holding the period back, and isolation.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  customDaily,
  syncState,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  customMetricSources,
  isCustomMetricKey,
  metricDefinition,
  queryMetrics,
  QueryError,
  runQuery,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID();
const sheet = { one: randomUUID(), two: randomUUID(), hidden: randomUUID(), other: randomUUID() };
const run = randomUUID();
const names: Record<string, string> = {
  [sheet.one]: "Offline sheet",
  [sheet.two]: "Agency sheet",
  [sheet.hidden]: "Hidden sheet",
  [sheet.other]: "Other workspace sheet",
};

const fact = (
  workspaceId: string,
  connectionId: string,
  date: string,
  metric: string,
  value: string,
  dimsKey = "Radio",
) => ({
  workspaceId,
  connectionId,
  date,
  dimsKey,
  metric,
  label: `${metric} header`,
  dimensions: { Channel: dimsKey },
  sourceTz: "Europe/Berlin",
  value,
  runId: run,
});

describe("custom metric keys", () => {
  it("knows a custom key from anything else", () => {
    expect(isCustomMetricKey("custom.offline_leads")).toBe(true);
    expect(isCustomMetricKey("custom.umsätze")).toBe(true);
    expect(isCustomMetricKey("custom.बिक्री")).toBe(true);
    for (const key of [
      "custom.",
      "custom._x",
      "custom.x_",
      "custom.a b",
      "custom.Spend",
      "spend",
      "custom",
    ]) {
      expect(isCustomMetricKey(key), key).toBe(false);
    }
    expect(metricDefinition("custom.calls")).toMatchObject({ aggregation: "sum", label: "calls" });
    expect(metricDefinition("spend")?.label).toBe("Spend");
    expect(metricDefinition("custom.")).toBeUndefined();
  });
});

describe.runIf(adminUrl)("custom metrics, queried", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery> & Pick<MetricQuery, "metrics">) =>
    inA((tx) =>
      queryMetrics(tx, {
        brandId: brand,
        from: "2026-03-02",
        to: "2026-03-04",
        granularity: "day",
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_custom");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, ids] of [
      [A, brand, [sheet.one, sheet.two, sheet.hidden]],
      [B, otherBrand, [sheet.other]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: "Europe/Berlin",
          reportingCurrency: "EUR",
        });
        await tx.insert(connections).values(
          ids.map((id) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider: "sheets",
            externalAccountId: id,
            name: names[id] ?? "sheet",
            accountTimeZone: "Europe/Berlin",
            inReports: id !== sheet.hidden,
          })),
        );
        await tx.execute(
          sql`select ensure_month_partitions('wh.custom_daily'::regclass, '2026-03-01', '2026-03-31')`,
        );
      });
    }
    await inA((tx) =>
      tx.insert(customDaily).values([
        fact(A, sheet.one, "2026-03-02", "calls", "3"),
        fact(A, sheet.one, "2026-03-02", "calls", "4.5", "Print"),
        fact(A, sheet.two, "2026-03-02", "calls", "0.25"),
        // Another column on a day with no calls: calls that day are no data, not zero.
        fact(A, sheet.one, "2026-03-03", "spend", "99"),
        fact(A, sheet.two, "2026-03-04", "calls", "0"),
        fact(A, sheet.hidden, "2026-03-02", "calls", "1000"),
      ]),
    );
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(customDaily).values(fact(B, sheet.other, "2026-03-02", "calls", "500")),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("sums a custom metric over the brand's sheets in reports, exactly", async () => {
    const result = await query({ metrics: ["custom.calls", "custom.spend"] });
    expect(result.rows).toEqual([
      {
        from: "2026-03-02",
        to: "2026-03-02",
        values: { "custom.calls": "7.75", "custom.spend": null },
      },
      {
        from: "2026-03-03",
        to: "2026-03-03",
        values: { "custom.calls": null, "custom.spend": "99" },
      },
      {
        from: "2026-03-04",
        to: "2026-03-04",
        values: { "custom.calls": "0", "custom.spend": null },
      },
    ]);
    // Two sheets fed calls, so it says which; spend came from one.
    expect(result.warnings).toEqual([
      {
        code: "custom_metric_mixed_sources",
        metric: "custom.calls",
        connections: [
          { id: sheet.two, name: "Agency sheet" },
          { id: sheet.one, name: "Offline sheet" },
        ],
      },
    ]);
    const [total] = (await query({ metrics: ["custom.calls"], granularity: "total" })).rows;
    expect(total?.values).toEqual({ "custom.calls": "7.75" });
  });

  it("doesn't warn when only one connection fed the days asked for", async () => {
    // Only sheet two has calls on the 4th; the hidden sheet isn't in reports.
    const result = await query({ metrics: ["custom.calls"], from: "2026-03-04" });
    expect(result.rows[0]?.values).toEqual({ "custom.calls": "0" });
    expect(result.warnings).toEqual([]);
  });

  it("lists the connections feeding each custom metric, without other workspaces'", async () => {
    const all = await inA((tx) => customMetricSources(tx, brand));
    const source = (id: string, inReports = true) => ({
      id,
      name: names[id],
      provider: "sheets",
      inReports,
    });
    expect(all).toEqual([
      {
        metric: "custom.calls",
        connections: [
          { ...source(sheet.two), header: "calls header" },
          { ...source(sheet.hidden, false), header: "calls header" },
          { ...source(sheet.one), header: "calls header" },
        ],
      },
      { metric: "custom.spend", connections: [{ ...source(sheet.one), header: "spend header" }] },
    ]);
    // Only the keys asked for, in order, each listed even when nothing feeds it.
    expect(
      await inA((tx) =>
        customMetricSources(tx, brand, ["custom.spend", "spend", "custom.nothing"]),
      ),
    ).toEqual([
      { metric: "custom.spend", connections: [{ ...source(sheet.one), header: "spend header" }] },
      { metric: "custom.nothing", connections: [] },
    ]);
    // Workspace A can't see B's brand or rows, even naming B's brand.
    expect(await inA((tx) => customMetricSources(tx, otherBrand))).toEqual([]);
    const fromB = await c.tenant.withWorkspace(B, (tx) => customMetricSources(tx, otherBrand));
    expect(fromB.map((m) => m.connections.map((s) => s.id))).toEqual([[sheet.other]]);
  });

  it("answers the query API with each custom metric's sources and the warning", async () => {
    const response = await inA((tx) =>
      runQuery(
        tx,
        {
          brand_id: brand,
          metrics: ["custom.calls", "spend", "custom.nothing"],
          from: "2026-03-02",
          to: "2026-03-04",
          granularity: "total",
          compare: "previous_period",
        },
        { now: new Date("2026-03-10T12:00:00Z") },
      ),
    );
    // Sources in reports only: the hidden sheet isn't read.
    expect(response.meta.custom_metrics).toEqual([
      {
        metric: "custom.calls",
        connections: [
          { id: sheet.two, name: "Agency sheet", header: "calls header" },
          { id: sheet.one, name: "Offline sheet", header: "calls header" },
        ],
      },
      { metric: "custom.nothing", connections: [] },
    ]);
    expect(response.meta.warnings).toContainEqual({
      code: "custom_metric_mixed_sources",
      metric: "custom.calls",
      connections: [
        { id: sheet.two, name: "Agency sheet" },
        { id: sheet.one, name: "Offline sheet" },
      ],
    });
    // The compared days have no rows, so nothing is summed there.
    expect(response.meta.compare_warnings).not.toContainEqual(
      expect.objectContaining({ code: "custom_metric_mixed_sources" }),
    );
    const plain = await inA((tx) =>
      runQuery(tx, {
        brand_id: brand,
        metrics: ["spend"],
        from: "2026-03-02",
        to: "2026-03-04",
        granularity: "total",
      }),
    );
    expect(plain.meta).not.toHaveProperty("custom_metrics");
  });

  it("answers null for a key no sheet has", async () => {
    const result = await query({ metrics: ["custom.nothing"], granularity: "total" });
    expect(result.rows[0]?.values).toEqual({ "custom.nothing": null });
  });

  it("holds the period back for a sheet that has synced only part of it", async () => {
    await inA((tx) =>
      tx.insert(syncState).values({
        workspaceId: A,
        connectionId: sheet.two,
        stream: "table_daily",
        completeThrough: "2026-03-02",
      }),
    );
    const result = await query({ metrics: ["custom.calls"] });
    expect(result.completeThrough).toBe("2026-03-02");
    // Both sheets still fed the days left, so they're still summed.
    expect(result.warnings).toEqual([
      {
        code: "sync_behind",
        connectionId: sheet.two,
        stream: "table_daily",
        completeThrough: "2026-03-02",
      },
      {
        code: "custom_metric_mixed_sources",
        metric: "custom.calls",
        connections: [
          { id: sheet.two, name: "Agency sheet" },
          { id: sheet.one, name: "Offline sheet" },
        ],
      },
    ]);
  });

  it("refuses a malformed custom key, and can't see another workspace's brand", async () => {
    await expect(query({ metrics: ["custom.Bad key"] })).rejects.toThrow(/unknown metric/);
    await expect(query({ brandId: otherBrand, metrics: ["custom.calls"] })).rejects.toThrow(
      QueryError,
    );
  });
});
