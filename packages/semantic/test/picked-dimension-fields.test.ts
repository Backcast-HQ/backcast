// A picked dimension read by the brand's own fields (ADR 0044, item 45): a custom dimension's
// rule, a lookup and a `where` condition (a custom metric's filter) read `ga4.custom_event.form_id`
// from its pick's rows, as a group_by of it does. The Fields page offers it among the brand's
// dimensions with the flag on, ranks its values, and lists a lookup's unnamed ones. One workspace
// never reads another's.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connectionFieldPicks,
  connections,
  createField,
  createLookup,
  pickedDaily,
  syncState,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  brandDimensions,
  queryMetrics,
  rankedValues,
  unnamedValues,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID();
const site = randomUUID();
const blog = randomUUID();
const otherSite = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");

const FORM = "customEvent:form_id";
const FORM_KEY = "ga4.custom_event.form_id";
const PAGE = "pagePath";
const EVENT_METRICS = { event_count: "eventCount", key_events: "keyEvents" };
const dimension = (id: string, key: string) => ({
  id,
  kind: "dimension",
  family: "event",
  label: id === FORM ? "Form ID" : "Page path",
  key,
});

let hash = 0;
const row = (
  workspaceId: string,
  connectionId: string,
  pickKey: string,
  dims: Record<string, string | null>,
  amount: string,
  over: Partial<typeof pickedDaily.$inferInsert> = {},
): typeof pickedDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date: "2026-03-02",
  period: "day",
  pickKey,
  dims,
  dimsKey: (hash++).toString(16).padStart(32, "0"),
  metric: "eventCount",
  amount,
  currency: null,
  sourceTz: "America/New_York",
  runId: randomUUID(),
  ...over,
});

describe.runIf(adminUrl)("picked dimensions, read by fields", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const query = (q: Partial<MetricQuery>): MetricQuery => ({
    brandId: brand,
    metrics: ["event_count"],
    from: "2026-03-02",
    to: "2026-03-03",
    granularity: "total",
    now,
    ...q,
  });
  const byGroup = (
    rows: readonly { dimensions?: Record<string, string | null>; values: object }[],
  ) =>
    Object.fromEntries(rows.map((r) => [String(Object.values(r.dimensions ?? {})[0]), r.values]));

  beforeEach(() => {
    vi.stubEnv("BACKCAST_LOOKUP_TABLES", "on");
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "on");
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_picked_fields");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, conns] of [
      [
        A,
        brand,
        [
          [site, "Store site"],
          [blog, "Blog"],
        ],
      ],
      [B, otherBrand, [[otherSite, "Other site"]]],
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
          conns.map(([id, name]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider: "ga4",
            externalAccountId: id,
            name,
            accountTimeZone: "America/New_York",
            accountCurrency: "USD",
          })),
        );
        await tx.execute(
          sql`select ensure_month_partitions('wh.picked_daily'::regclass, '2026-02-01', '2026-03-31')`,
        );
        for (const [id] of conns) {
          await tx.insert(syncState).values({
            workspaceId: ws,
            connectionId: id,
            stream: "picked_fields",
            completeThrough: "2026-03-19",
          });
        }
      });
    }
    const pick = (ws: string, connectionId: string, fields: object[]) => ({
      workspaceId: ws,
      connectionId,
      pickKey: fields
        .map((f) => (f as { id: string }).id)
        .sort()
        .join("|"),
      fields: fields as never,
      key: fields.length === 1 ? (fields[0] as { key: string }).key : null,
      familyMetrics: EVENT_METRICS,
      status: "live" as const,
    });
    await inA(async (tx) => {
      await tx.insert(connectionFieldPicks).values([
        pick(A, site, [dimension(FORM, FORM_KEY)]),
        // The blog picked the form only with the page: its rows are added across pages.
        pick(A, blog, [dimension(FORM, FORM_KEY), dimension(PAGE, "ga4.page_path")]),
      ]);
      await tx
        .insert(pickedDaily)
        .values([
          row(A, site, FORM, { [FORM]: "contact" }, "10"),
          row(A, site, FORM, { [FORM]: "quote" }, "6"),
          row(A, site, FORM, { [FORM]: null }, "5", { date: "2026-03-03" }),
          row(A, blog, `${FORM}|${PAGE}`, { [FORM]: "contact", [PAGE]: "/a" }, "3"),
          row(A, blog, `${FORM}|${PAGE}`, { [FORM]: "newsletter", [PAGE]: "/b" }, "4"),
        ]);
      await createField(tx, A, brand, {
        key: "form_kind",
        label: "Form kind",
        rules: [
          {
            when: [{ field: FORM_KEY, op: "is_one_of", values: ["contact", "quote"] }],
            then: { value: "Sales" },
          },
        ],
        fallback: { value: "Other" },
      });
      await createLookup(
        tx,
        A,
        brand,
        {
          key: "form_name",
          label: "Form name",
          source: "ga4",
          dimension: FORM_KEY,
          fallback: { kind: "raw" },
        },
        [{ key: "contact", value: "Contact us" }],
        null,
      );
      // A field over the lookup reads the picked dimension through it.
      await createField(tx, A, brand, {
        key: "named",
        label: "Named",
        rules: [
          { when: [{ field: "form_name", op: "is", value: "Contact us" }], then: { value: "Yes" } },
        ],
        fallback: { value: "No" },
      });
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(connectionFieldPicks).values(pick(B, otherSite, [dimension(FORM, FORM_KEY)]));
      await tx.insert(pickedDaily).values(row(B, otherSite, FORM, { [FORM]: "contact" }, "5000"));
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("groups by a custom dimension whose rule reads a picked dimension", async () => {
    const answer = await inA((tx) => queryMetrics(tx, query({ groupBy: "form_kind" })));
    expect(byGroup(answer.rows)).toEqual({
      Sales: { event_count: "19" },
      // (not set) and the newsletter fall through to the fallback.
      Other: { event_count: "9" },
    });
    // What the field read is what `meta.picked_dimensions` describes.
    expect(new Set(answer.pickedDimensions?.map((u) => u.dimension))).toEqual(new Set([FORM_KEY]));
  });

  it("groups by a lookup on a picked dimension, and by a field reading the lookup", async () => {
    const answer = await inA((tx) => queryMetrics(tx, query({ groupBy: "form_name" })));
    expect(byGroup(answer.rows)).toEqual({
      "Contact us": { event_count: "13" },
      quote: { event_count: "6" },
      newsletter: { event_count: "4" },
      null: { event_count: "5" },
    });
    const named = await inA((tx) => queryMetrics(tx, query({ groupBy: "named" })));
    expect(byGroup(named.rows)).toEqual({
      Yes: { event_count: "13" },
      No: { event_count: "15" },
    });
  });

  it("filters by a where condition reading a picked dimension, as a custom metric's filter does", async () => {
    const answer = await inA((tx) =>
      queryMetrics(
        tx,
        query({
          where: [{ match: "all", when: [{ field: FORM_KEY, op: "starts_with", value: "con" }] }],
        }),
      ),
    );
    expect(answer.rows[0]?.values).toEqual({ event_count: "13" });
    expect(new Set(answer.pickedDimensions?.map((u) => u.dimension))).toEqual(new Set([FORM_KEY]));
  });

  it("offers picked dimensions on the Fields page with the flag on, ranked by the pick's own metric", async () => {
    const dims = await inA((tx) => brandDimensions(tx, brand));
    expect(dims).toContainEqual({ dimension: FORM_KEY, sources: ["ga4"], label: "Form ID" });
    expect(dims).toContainEqual({
      dimension: "ga4.page_path",
      sources: ["ga4"],
      label: "Page path",
    });
    const ranked = await inA((tx) =>
      rankedValues(tx, brand, FORM_KEY, "2026-03-02", "2026-03-03", now),
    );
    expect(ranked).toEqual([
      {
        platform: "ga4",
        metric: "event_count",
        rows: [
          { value: "contact", total: "13" },
          { value: "quote", total: "6" },
          { value: null, total: "5" },
          { value: "newsletter", total: "4" },
        ],
      },
    ]);
    const unnamed = await inA((tx) =>
      unnamedValues(
        tx,
        brand,
        { source: "ga4", dimension: FORM_KEY, entries: [{ key: "contact", value: "Contact us" }] },
        "2026-03-02",
        "2026-03-03",
        now,
      ),
    );
    expect(unnamed).toMatchObject({
      metric: "event_count",
      total: "28",
      unnamedCount: 2,
      values: [
        { value: "quote", total: "6", days: 1 },
        { value: "newsletter", total: "4", days: 1 },
      ],
    });
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "off");
    expect((await inA((tx) => brandDimensions(tx, brand))).map((d) => d.dimension)).not.toContain(
      FORM_KEY,
    );
  });

  it("never reads another workspace's picks or rows", async () => {
    const asB = await c.tenant.withWorkspace(B, async (tx) => ({
      dims: await brandDimensions(tx, otherBrand),
      // A's field isn't B's.
      answer: await queryMetrics(tx, { ...query({ groupBy: FORM_KEY }), brandId: otherBrand }),
    }));
    expect(asB.dims.filter((d) => d.dimension.startsWith("ga4."))).toEqual([
      { dimension: FORM_KEY, sources: ["ga4"], label: "Form ID" },
    ]);
    expect(byGroup(asB.answer.rows)).toEqual({ contact: { event_count: "5000" } });
  });
});
