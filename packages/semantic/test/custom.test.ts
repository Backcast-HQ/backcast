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
  isCustomMetricKey,
  metricDefinition,
  queryMetrics,
  QueryError,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID();
const sheet = { one: randomUUID(), two: randomUUID(), hidden: randomUUID(), other: randomUUID() };
const run = randomUUID();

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
  label: metric,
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
            name: "sheet",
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
    expect(result.warnings).toEqual([]);
    const [total] = (await query({ metrics: ["custom.calls"], granularity: "total" })).rows;
    expect(total?.values).toEqual({ "custom.calls": "7.75" });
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
    expect(result.warnings).toEqual([
      {
        code: "sync_behind",
        connectionId: sheet.two,
        stream: "table_daily",
        completeThrough: "2026-03-02",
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
