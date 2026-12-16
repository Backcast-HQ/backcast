// Picked dimensions in queries (ADR 0044, Stack A step 5b): `<provider>.<field>` in group_by and
// filter, read from the pick's own rows in wh.picked_daily. A standard metric reads its family
// metric through the pick's `family_metrics`, a picked metric its own id; another source's metric
// answers null; a combination answers where no single pick does; users are read at their stored
// period; and one workspace never reads another's picks or rows.
import { randomUUID } from "node:crypto";
import type { QueryRequest, QueryRow } from "@backcast/core";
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
import { runQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID();
const ga4 = randomUUID();
const ga4Two = randomUUID();
const ga4Three = randomUUID();
const ads = randomUUID();
const otherGa4 = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const on = { now, sourcedMetrics: true, sourceFields: true };

const FORM = "customEvent:form_id";
const FORM_KEY = "ga4.custom_event.form_id";
const PAGE = "pagePath";
const QUOTE = "customEvent:quote_value";
const TIER = "customUser:tier";
const TIER_KEY = "ga4.custom_user.tier";
const EVENT_METRICS = {
  event_count: "eventCount",
  key_events: "keyEvents",
  event_value: "eventValue",
};

const dimension = (id: string, key: string, family = "event") => ({
  id,
  kind: "dimension",
  family,
  label: id,
  key,
});
const quoteField = {
  id: QUOTE,
  kind: "metric",
  family: "event",
  label: "Quote value",
  type: "amount",
  aggregation: "sum",
  key: "field.custom_event.quote_value@ga4",
};

const PLAN = "customUser:plan";
const SCROLLED = "scrolledUsers";
const CHANNEL = "sessionDefaultChannelGroup";
const scrolledField = {
  id: SCROLLED,
  kind: "metric",
  family: "user",
  label: "Scrolled users",
  type: "count",
  aggregation: "distinct",
  key: "field.scrolled_users@ga4",
};

let hash = 0;
const row = (
  workspaceId: string,
  connectionId: string,
  pickKey: string,
  dims: Record<string, string | null>,
  metric: string,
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
  metric,
  amount,
  currency: metric === "eventCount" ? null : "USD",
  sourceTz: "America/New_York",
  runId: randomUUID(),
  ...over,
});

describe.runIf(adminUrl)("picked dimensions, queried", () => {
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
  const byGroup = (rows: readonly QueryRow[]) =>
    Object.fromEntries(rows.map((r) => [String(Object.values(r.dimensions ?? {})[0]), r.values]));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_picked_dims");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, conns] of [
      [
        A,
        brand,
        [
          [ga4, "ga4", "Store site"],
          [ga4Two, "ga4", "Blog"],
          [ga4Three, "ga4", "Shop"],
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
    const pick = (
      ws: string,
      connectionId: string,
      fields: object[],
      familyMetrics: Record<string, string> = {},
    ) => ({
      workspaceId: ws,
      connectionId,
      pickKey: fields
        .map((f) => (f as { id: string }).id)
        .sort()
        .join("|"),
      fields: fields as never,
      key: fields.length === 1 ? (fields[0] as { key: string }).key : null,
      familyMetrics,
      status: "live" as const,
    });
    await inA(async (tx) => {
      await tx.insert(connectionFieldPicks).values([
        // The store site picked the form alone; the blog only with the page, as a combination.
        pick(A, ga4, [dimension(FORM, FORM_KEY)], EVENT_METRICS),
        pick(A, ga4, [quoteField]),
        pick(
          A,
          ga4Two,
          [dimension(FORM, FORM_KEY), dimension(PAGE, "ga4.page_path")],
          EVENT_METRICS,
        ),
        {
          ...pick(A, ga4, [dimension(TIER, TIER_KEY, "user")], {
            web_users: "activeUsers",
            new_users: "newUsers",
          }),
          // A person has more than one tier over a week: GA4's check said so.
          overlapMetrics: ["activeUsers", "scrolledUsers"],
        },
        pick(A, ga4, [scrolledField]),
        // The blog picked the tier only with the plan: its users can't be added across plans.
        pick(
          A,
          ga4Two,
          [dimension(TIER, TIER_KEY, "user"), dimension(PLAN, "ga4.custom_user.plan", "user")],
          { web_users: "activeUsers" },
        ),
      ]);
      await tx.insert(pickedDaily).values([
        row(A, ga4, FORM, { [FORM]: "contact" }, "eventCount", "10"),
        row(A, ga4, FORM, { [FORM]: "contact" }, QUOTE, "250.5"),
        row(A, ga4, FORM, { [FORM]: null }, "eventCount", "5", { date: "2026-03-03" }),
        row(A, ga4, FORM, { [FORM]: "(other)" }, "eventCount", "2", { folded: true }),
        // The quote's own pick: its total, never added to its rows by form.
        row(A, ga4, QUOTE, { eventName: "generate_lead" }, QUOTE, "250.5"),
        // The blog's combination: the form's rows added across pages.
        row(A, ga4Two, `${FORM}|${PAGE}`, { [FORM]: "contact", [PAGE]: "/a" }, "eventCount", "3"),
        row(A, ga4Two, `${FORM}|${PAGE}`, { [FORM]: "contact", [PAGE]: "/b" }, "eventCount", "4"),
        // Users by tier at each stored period, never added across them.
        row(A, ga4, TIER, { [TIER]: "gold" }, "activeUsers", "7", { currency: null }),
        row(A, ga4, TIER, { [TIER]: "gold" }, "activeUsers", "9", {
          date: "2026-03-03",
          currency: null,
        }),
        row(A, ga4, TIER, { [TIER]: "gold" }, "activeUsers", "12", {
          period: "week",
          currency: null,
        }),
        row(A, ga4, TIER, { [TIER]: "silver" }, "activeUsers", "4", {
          period: "week",
          currency: null,
        }),
        row(A, ga4Two, `${PLAN}|${TIER}`, { [TIER]: "gold", [PLAN]: "a" }, "activeUsers", "100", {
          period: "week",
          currency: null,
        }),
        // A picked people count: its own pick's rows at each period, and by tier.
        ...[
          ["2026-03-02", "day", "3"],
          ["2026-03-03", "day", "4"],
          ["2026-03-02", "week", "6"],
          ["2026-03-01", "month", "20"],
        ].map(([date, period, n]) =>
          row(A, ga4, SCROLLED, { [CHANNEL]: "Direct" }, SCROLLED, n as string, {
            date: date as string,
            period: period as "day" | "week" | "month",
            currency: null,
          }),
        ),
        row(A, ga4, TIER, { [TIER]: "gold" }, SCROLLED, "5", { period: "week", currency: null }),
      ]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx
        .insert(connectionFieldPicks)
        .values(pick(B, otherGa4, [dimension(FORM, FORM_KEY)], EVENT_METRICS));
      await tx
        .insert(pickedDaily)
        .values(row(B, otherGa4, FORM, { [FORM]: "contact" }, "eventCount", "5000"));
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("groups a standard metric by a picked dimension, from the pick's rows, (not set) and (other) kept", async () => {
    const answer = await inA((tx) =>
      runQuery(tx, request({ metrics: ["event_count@ga4"], group_by: FORM_KEY }), on),
    );
    expect(byGroup(answer.rows)).toEqual({
      // The store site's own pick and the blog's combination, added across its pages.
      contact: { "event_count@ga4": "17" },
      null: { "event_count@ga4": "5" },
      "(other)": { "event_count@ga4": "2" },
    });
    // The shop picked nothing: its part is in no group, and the answer says so.
    expect(answer.meta.warnings).toEqual([
      {
        code: "picked_dimension_missing_connection",
        dimension: FORM_KEY,
        connection: { id: ga4Three, name: "Shop" },
      },
    ]);
  });

  it("groups a picked metric of the family by it, from the dimension's rows", async () => {
    const answer = await inA((tx) =>
      runQuery(
        tx,
        request({ metrics: ["field.custom_event.quote_value@ga4"], group_by: FORM_KEY }),
        on,
      ),
    );
    expect(byGroup(answer.rows).contact).toEqual({ "field.custom_event.quote_value@ga4": "250.5" });
  });

  it("answers no value, never 0, for a group or day with no rows of a picked metric", async () => {
    const quote = "field.custom_event.quote_value@ga4";
    const total = await inA((tx) =>
      runQuery(tx, request({ metrics: [quote, "event_count@ga4"], group_by: FORM_KEY }), on),
    );
    // "(not set)" and "(other)" have events but no quote value: no data, not $0.
    expect(byGroup(total.rows)).toEqual({
      contact: { [quote]: "250.5", "event_count@ga4": "17" },
      null: { [quote]: null, "event_count@ga4": "5" },
      "(other)": { [quote]: null, "event_count@ga4": "2" },
    });
    const days = await inA((tx) =>
      runQuery(
        tx,
        request({ metrics: [quote, "event_count@ga4"], granularity: "day", group_by: FORM_KEY }),
        on,
      ),
    );
    const at = (form: string | null, from: string) =>
      days.rows.find((r) => r.dimensions?.[FORM_KEY] === form && r.from === from)?.values;
    // A day without the quote's rows is no data, in its own group too.
    expect(at("contact", "2026-03-03")?.[quote]).toBeNull();
    expect(at(null, "2026-03-02")?.[quote]).toBeNull();
    // A standard metric keeps ADR 0009's rule: a day the source reported is 0 where a group has
    // no rows of it.
    expect(at(null, "2026-03-02")?.["event_count@ga4"]).toBe("0");
  });

  it("answers no value for a group with no rows of a picked people count", async () => {
    const scrolled = "field.scrolled_users@ga4";
    const answer = await inA((tx) =>
      runQuery(
        tx,
        request({
          metrics: ["web_users@ga4", scrolled],
          from: "2026-03-02",
          to: "2026-03-08",
          group_by: TIER_KEY,
        }),
        on,
      ),
    );
    expect(byGroup(answer.rows)).toEqual({
      gold: { "web_users@ga4": "12", [scrolled]: "5" },
      silver: { "web_users@ga4": "4", [scrolled]: null },
    });
  });

  it("filters by a picked dimension's values", async () => {
    const answer = await inA((tx) =>
      runQuery(
        tx,
        request({
          metrics: ["event_count@ga4"],
          filter: { dimension: FORM_KEY, values: ["contact", null] },
        }),
        on,
      ),
    );
    expect(answer.rows[0]?.values["event_count@ga4"]).toBe("22");
  });

  it("answers null for a metric the pick didn't land, and for another source's", async () => {
    const answer = await inA((tx) =>
      runQuery(
        tx,
        request({ metrics: ["sessions@ga4", "spend@google-ads"], group_by: FORM_KEY }),
        on,
      ),
    );
    for (const r of answer.rows) {
      expect(r.values["sessions@ga4"]).toBeNull();
      expect(r.values["spend@google-ads"]).toBeNull();
    }
    expect(answer.meta.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "not_by_dimension", metric: "sessions@ga4" }),
        expect.objectContaining({ code: "not_by_dimension", metric: "spend@google-ads" }),
      ]),
    );
  });

  it("reads users at their stored period, never added across days", async () => {
    const week = await inA((tx) =>
      runQuery(
        tx,
        request({
          metrics: ["web_users@ga4"],
          from: "2026-03-02",
          to: "2026-03-08",
          group_by: TIER_KEY,
        }),
        on,
      ),
    );
    expect(byGroup(week.rows).gold).toEqual({ "web_users@ga4": "12" });
    // The blog's users by tier are only in a combination with the plan: left out, and named.
    expect(week.meta.warnings).toContainEqual({
      code: "picked_dimension_missing_connection",
      dimension: TIER_KEY,
      connection: { id: ga4Two, name: "Blog" },
      metric: "web_users@ga4",
    });
    // A person can have two tiers in a week: each value is right, with no total of them.
    expect(week.meta.warnings).toContainEqual({
      code: "overlapping_values",
      metric: "web_users@ga4",
      input: "web_users",
      dimension: TIER_KEY,
    });
    const day = await inA((tx) =>
      runQuery(
        tx,
        request({ metrics: ["web_users@ga4"], granularity: "day", group_by: TIER_KEY }),
        on,
      ),
    );
    const gold = day.rows.filter((r) => r.dimensions?.[TIER_KEY] === "gold");
    expect(gold.map((r) => r.values["web_users@ga4"])).toEqual(["7", "9"]);
  });

  it("never adds overlapping values together: a filter keeping two of them answers null", async () => {
    const answer = await inA((tx) =>
      runQuery(
        tx,
        request({
          metrics: ["web_users@ga4"],
          from: "2026-03-02",
          to: "2026-03-08",
          filter: { dimension: TIER_KEY, values: ["gold", "silver"] },
        }),
        on,
      ),
    );
    expect(answer.rows[0]?.values["web_users@ga4"]).toBeNull();
    expect(answer.meta.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", dimension: TIER_KEY }),
    );
  });

  it("counts a picked people metric at its stored period, never across periods", async () => {
    const metric = "field.scrolled_users@ga4";
    const ask = (r: Partial<QueryRequest>) =>
      inA((tx) => runQuery(tx, request({ metrics: [metric], ...r }), on));
    const week = await ask({ to: "2026-03-08" });
    expect(week.rows[0]?.values[metric]).toBe("6");
    const days = await ask({ granularity: "day" });
    expect(days.rows.map((r) => r.values[metric])).toEqual(["3", "4"]);
    // Two days are no stored period: no value, never 3 + 4.
    const two = await ask({});
    expect(two.rows[0]?.values[metric]).toBeNull();
    expect(two.meta.warnings).toContainEqual(expect.objectContaining({ code: "not_by_period" }));
    // By a picked dimension of its family, from that dimension's rows, overlapping.
    const byTier = await ask({ to: "2026-03-08", group_by: TIER_KEY });
    expect(byGroup(byTier.rows).gold).toEqual({ [metric]: "5" });
    expect(byTier.meta.warnings).toContainEqual(
      expect.objectContaining({ code: "overlapping_values", metric }),
    );
  });

  it("refuses picked dimensions with the flag off", async () => {
    await expect(
      inA((tx) =>
        runQuery(tx, request({ metrics: ["event_count@ga4"], group_by: FORM_KEY }), {
          ...on,
          sourceFields: false,
        }),
      ),
    ).rejects.toThrow(/aren't turned on/);
  });

  it("never reads another workspace's picks or rows", async () => {
    const answer = await inA((tx) =>
      runQuery(tx, request({ metrics: ["event_count@ga4"], group_by: FORM_KEY }), on),
    );
    expect(byGroup(answer.rows).contact).toEqual({ "event_count@ga4": "17" });
    const asB = await c.tenant.withWorkspace(B, (tx) =>
      runQuery(
        tx,
        { ...request({ metrics: ["event_count@ga4"], group_by: FORM_KEY }), brand_id: otherBrand },
        on,
      ),
    );
    expect(byGroup(asB.rows).contact).toEqual({ "event_count@ga4": "5000" });
  });

  it("says what each picked dimension is, on each connection, in meta.picked_dimensions", async () => {
    const answer = await inA((tx) =>
      runQuery(tx, request({ metrics: ["event_count@ga4"], group_by: FORM_KEY }), on),
    );
    const live = { status: "live", cadence_hours: null, missing_since: null };
    // By connection name: the blog reads it from its combination with the page.
    expect(answer.meta.picked_dimensions).toEqual([
      {
        dimension: FORM_KEY,
        field: FORM,
        label: FORM,
        combined_with: [PAGE],
        ...live,
        connection: { id: ga4Two, name: "Blog" },
      },
      {
        dimension: FORM_KEY,
        field: FORM,
        label: FORM,
        combined_with: [],
        ...live,
        connection: { id: ga4, name: "Store site" },
      },
    ]);
    // The picked metrics' list is unchanged: it never holds a dimension.
    expect(answer.meta.picked_fields).toBeUndefined();
    // A filter uses one too, with a picked metric's own entry beside it.
    const filtered = await inA((tx) =>
      runQuery(
        tx,
        request({
          metrics: ["field.custom_event.quote_value@ga4"],
          filter: { dimension: FORM_KEY, values: ["contact"] },
        }),
        on,
      ),
    );
    expect(filtered.meta.picked_dimensions?.map((p) => p.connection.name)).toEqual([
      "Blog",
      "Store site",
    ]);
    expect(filtered.meta.picked_fields?.map((p) => p.metric)).toEqual([
      "field.custom_event.quote_value@ga4",
    ]);
    // None without a picked dimension.
    const plain = await inA((tx) => runQuery(tx, request({ metrics: ["event_count@ga4"] }), on));
    expect(plain.meta.picked_dimensions).toBeUndefined();
  });

  it("names a missing pick, and never another workspace's, in meta.picked_dimensions", async () => {
    const since = new Date("2026-03-10T00:00:00Z");
    await inA((tx) =>
      tx
        .update(connectionFieldPicks)
        .set({ status: "missing", missingSince: since, cadenceHours: 24 })
        .where(sql`${connectionFieldPicks.pickKey} = ${FORM}`),
    );
    try {
      const answer = await inA((tx) =>
        runQuery(tx, request({ metrics: ["event_count@ga4"], group_by: FORM_KEY }), on),
      );
      expect(answer.meta.picked_dimensions?.find((p) => p.connection.id === ga4)).toMatchObject({
        status: "missing",
        cadence_hours: 24,
        missing_since: since.toISOString(),
      });
      expect(answer.meta.picked_dimensions?.map((p) => p.connection.id)).not.toContain(otherGa4);
      // B's own pick of the same field, on B's brand only, its status B's own.
      const asB = await c.tenant.withWorkspace(B, (tx) =>
        runQuery(
          tx,
          {
            ...request({ metrics: ["event_count@ga4"], group_by: FORM_KEY }),
            brand_id: otherBrand,
          },
          on,
        ),
      );
      expect(asB.meta.picked_dimensions).toEqual([
        expect.objectContaining({
          status: "live",
          connection: { id: otherGa4, name: "Other site" },
        }),
      ]);
      // A's brand isn't B's to ask for.
      await expect(
        c.tenant.withWorkspace(B, (tx) =>
          runQuery(tx, request({ metrics: ["event_count@ga4"], group_by: FORM_KEY }), on),
        ),
      ).rejects.toThrow();
    } finally {
      await inA((tx) =>
        tx
          .update(connectionFieldPicks)
          .set({ status: "live", missingSince: null, cadenceHours: null })
          .where(sql`${connectionFieldPicks.pickKey} = ${FORM}`),
      );
    }
  });
});
