// Picked metrics (ADR 0044, Stack A step 5): `field.<name>@<source>` read from wh.picked_daily
// under each metric's own pick, by day, never with the rows a picked dimension landed it with;
// what each one is in `meta.picked_fields`; a field the platform dropped warned of; the flags; and
// one workspace never reading another's picks or rows.
import { randomUUID } from "node:crypto";
import type { QueryRequest } from "@backcast/core";
import {
  brands,
  connect,
  connectionFieldPicks,
  connections,
  pickedDaily,
  syncState,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPickedMetricKey, metricDefinition, runQuery, sourcedKeyProblem } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID();
const ga4 = randomUUID();
const ga4Two = randomUUID();
const ads = randomUUID();
const otherGa4 = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const on = { now, sourcedMetrics: true, sourceFields: true };

const QUOTE = "customEvent:quote_value";
const quoteField = {
  id: QUOTE,
  kind: "metric",
  family: "event",
  label: "Quote value",
  type: "amount",
  aggregation: "sum",
  key: "field.custom_event.quote_value@ga4",
};
const usersField = {
  id: "scrolledUsers",
  kind: "metric",
  family: "user",
  label: "Scrolled users",
  type: "count",
  aggregation: "distinct",
  key: "field.scrolled_users@ga4",
};

const row = (
  workspaceId: string,
  connectionId: string,
  date: string,
  amount: string,
  over: Partial<typeof pickedDaily.$inferInsert> = {},
): typeof pickedDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date,
  period: "day",
  pickKey: QUOTE,
  dims: { eventName: "generate_lead" },
  dimsKey: "0".repeat(32),
  metric: QUOTE,
  amount,
  currency: "USD",
  sourceTz: "America/New_York",
  runId: randomUUID(),
  ...over,
});

describe("picked metric keys", () => {
  it("knows a picked field's key, sourced only by a provider", () => {
    expect(isPickedMetricKey("field.custom_event.quote_value")).toBe(true);
    expect(isPickedMetricKey("field.")).toBe(false);
    expect(isPickedMetricKey("field.Quote")).toBe(false);
    expect(metricDefinition("field.all_conversions_value")).toMatchObject({ aggregation: "sum" });
    expect(sourcedKeyProblem("field.all_conversions_value@google-ads")).toBeNull();
    expect(sourcedKeyProblem(`field.x@${randomUUID()}`)).toMatch(/provider/);
  });
});

describe.runIf(adminUrl)("picked metrics, queried", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const request = (r: Partial<QueryRequest> & Pick<QueryRequest, "metrics">): QueryRequest => ({
    brand_id: brand,
    from: "2026-03-02",
    to: "2026-03-03",
    granularity: "total",
    ...r,
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_picked");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, conns] of [
      [
        A,
        brand,
        [
          [ga4, "ga4", "Store site"],
          [ga4Two, "ga4", "Blog"],
          [ads, "google-ads", "Ads"],
        ],
      ],
      [B, otherBrand, [[otherGa4, "ga4", "Other site"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          conns.map(([id, provider, name]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider,
            externalAccountId: id,
            name,
            accountTimeZone: "America/New_York",
            accountCurrency: "USD",
          })),
        );
        await tx.execute(
          sql`select ensure_month_partitions('wh.picked_daily'::regclass, '2026-03-01', '2026-03-31')`,
        );
        for (const [id, provider] of conns) {
          if (provider !== "ga4") continue;
          await tx.insert(connectionFieldPicks).values([
            {
              workspaceId: ws,
              connectionId: id,
              pickKey: QUOTE,
              fields: [quoteField] as never,
              key: quoteField.key,
              status: "live",
            },
            {
              workspaceId: ws,
              connectionId: id,
              pickKey: "scrolledUsers",
              fields: [usersField] as never,
              key: usersField.key,
              status: "live",
            },
          ]);
          await tx.insert(syncState).values({
            workspaceId: ws,
            connectionId: id,
            stream: "picked_fields",
            completeThrough: "2026-03-19",
          });
        }
      });
    }
    await inA((tx) =>
      tx.insert(pickedDaily).values([
        row(A, ga4, "2026-03-02", "120.5"),
        row(A, ga4, "2026-03-03", "30", { dimsKey: "1".repeat(32), dims: { eventName: "x" } }),
        row(A, ga4Two, "2026-03-02", "10"),
        // The same metric landed with a picked dimension: the same value split another way.
        row(A, ga4, "2026-03-02", "120.5", { pickKey: "customEvent:form_id" }),
        // Days outside the range, and a week row, never read.
        row(A, ga4, "2026-03-05", "999"),
      ]),
    );
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(pickedDaily).values(row(B, otherGa4, "2026-03-02", "5000")),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("sums a picked metric over days and the source's connections, from its own pick only", async () => {
    const answer = await inA((tx) =>
      runQuery(tx, request({ metrics: ["field.custom_event.quote_value@ga4"] }), on),
    );
    expect(answer.rows[0]?.values["field.custom_event.quote_value@ga4"]).toBe("160.5");
    expect(answer.meta.warnings).toEqual([]);
  });

  it("splits by connection", async () => {
    const answer = await inA((tx) =>
      runQuery(
        tx,
        request({ metrics: ["field.custom_event.quote_value@ga4"], group_by: "connection" }),
        on,
      ),
    );
    const by = Object.fromEntries(
      answer.rows.map((r) => [
        r.dimensions?.connection,
        r.values["field.custom_event.quote_value@ga4"],
      ]),
    );
    expect(by).toEqual({ [ga4]: "150.5", [ga4Two]: "10" });
  });

  it("says what each picked field is, on each connection, in meta.picked_fields", async () => {
    const answer = await inA((tx) =>
      runQuery(tx, request({ metrics: ["field.custom_event.quote_value@ga4"] }), on),
    );
    expect(answer.meta.picked_fields).toEqual([
      expect.objectContaining({
        metric: "field.custom_event.quote_value@ga4",
        field: QUOTE,
        label: "Quote value",
        type: "amount",
        aggregation: "sum",
        status: "live",
        missing_since: null,
        connection: { id: ga4Two, name: "Blog" },
      }),
      expect.objectContaining({ connection: { id: ga4, name: "Store site" } }),
    ]);
  });

  it("warns of a field the platform no longer has, and keeps its rows", async () => {
    await inA((tx) =>
      tx
        .update(connectionFieldPicks)
        .set({ status: "missing", missingSince: new Date("2026-03-03T00:00:00Z") })
        .where(
          sql`${connectionFieldPicks.connectionId} = ${ga4Two} and ${connectionFieldPicks.pickKey} = ${QUOTE}`,
        ),
    );
    try {
      const answer = await inA((tx) =>
        runQuery(tx, request({ metrics: ["field.custom_event.quote_value@ga4"] }), on),
      );
      expect(answer.rows[0]?.values["field.custom_event.quote_value@ga4"]).toBe("160.5");
      expect(answer.meta.warnings).toContainEqual({
        code: "picked_field_missing",
        metric: "field.custom_event.quote_value@ga4",
        field: QUOTE,
        connection: { id: ga4Two, name: "Blog" },
        missing_since: "2026-03-03T00:00:00.000Z",
      });
    } finally {
      await inA((tx) =>
        tx
          .update(connectionFieldPicks)
          .set({ status: "live", missingSince: null })
          .where(sql`${connectionFieldPicks.connectionId} = ${ga4Two}`),
      );
    }
  });

  it("answers null, never 0, for a source with no pick of it, or people over days never stored as one period", async () => {
    const answer = await inA((tx) =>
      runQuery(
        tx,
        request({
          metrics: [
            "field.custom_event.quote_value@google-ads",
            "field.nothing@ga4",
            "field.scrolled_users@ga4",
          ],
        }),
        on,
      ),
    );
    const values = answer.rows[0]?.values ?? {};
    expect(values["field.custom_event.quote_value@google-ads"]).toBeNull();
    expect(values["field.nothing@ga4"]).toBeNull();
    expect(values["field.scrolled_users@ga4"]).toBeNull();
    expect(answer.meta.warnings.map((w) => w.code)).toContain("unbound_metric");
  });

  it("refuses picked keys with the flag off, and without a source", async () => {
    await expect(
      inA((tx) =>
        runQuery(tx, request({ metrics: ["field.custom_event.quote_value@ga4"] }), {
          ...on,
          sourceFields: false,
        }),
      ),
    ).rejects.toThrow(/aren't turned on/);
    await expect(
      inA((tx) => runQuery(tx, request({ metrics: ["field.custom_event.quote_value"] }), on)),
    ).rejects.toThrow(/names no source|sourced|source/);
  });

  it("never reads another workspace's picks or rows", async () => {
    const answer = await inA((tx) =>
      runQuery(tx, request({ metrics: ["field.custom_event.quote_value@ga4"] }), on),
    );
    expect(answer.meta.picked_fields?.map((p) => p.connection.id)).not.toContain(otherGa4);
    // B's own brand isn't A's to ask for.
    const asB = await c.tenant.withWorkspace(B, (tx) =>
      runQuery(
        tx,
        { ...request({ metrics: ["field.custom_event.quote_value@ga4"] }), brand_id: otherBrand },
        on,
      ),
    );
    expect(asB.rows[0]?.values["field.custom_event.quote_value@ga4"]).toBe("5000");
    await expect(
      c.tenant.withWorkspace(B, (tx) =>
        runQuery(tx, request({ metrics: ["field.custom_event.quote_value@ga4"] }), on),
      ),
    ).rejects.toThrow();
  });
});
