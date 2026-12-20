// CallRail's call and form metrics (ADR 0049) through the semantic layer: counts summed by day, a
// day the connection synced with no calls as 0 and a day outside what it synced as no data, values
// null (never 0) on a day no call had one, rates as ratios of sums, the call. and form.name
// breakdowns, leads@callrail from the brand's chosen outcomes and never GA4's, the overlap warning
// a custom sum of both carries, and tenant isolation. Every name and number is made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  callDaily,
  callTrackers,
  connect,
  connections,
  formSubmissionDaily,
  syncState,
  workspaces,
  type Connection,
  type LeadCallRule,
  type LeadFormRule,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leadBindingsFor, leadsUnboundFor, resolveInput } from "../src/bindings.ts";
import { overlapOf } from "../src/overlap.ts";
import { metricSources, querySourcedMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const callrailA = randomUUID();
const ga4A = randomUUID();
const callrailB = randomUUID();
const run = randomUUID();
const T1 = "TRK0001";
const T2 = "TRK0002";

const calls = (
  workspaceId: string,
  connectionId: string,
  date: string,
  over: Partial<typeof callDaily.$inferInsert> = {},
): typeof callDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date,
  trackerId: T1,
  source: "Google Ads",
  medium: "CPC",
  campaign: "Spring tune-ups",
  sourceTz: "America/Denver",
  calls: 4,
  answeredCalls: 3,
  voicemailCalls: 1,
  firstTimeCalls: 2,
  answeredFirstTimeCalls: 1,
  durationSeconds: 400,
  answeredDurationSeconds: 360,
  goodLeadCalls: 1,
  notALeadCalls: 1,
  callValue: null,
  valuedCalls: 0,
  currency: null,
  runId: run,
  ...over,
});
const forms = (
  workspaceId: string,
  connectionId: string,
  date: string,
  over: Partial<typeof formSubmissionDaily.$inferInsert> = {},
): typeof formSubmissionDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date,
  formName: "Request a quote",
  source: "Google Organic",
  medium: "Organic",
  campaign: "",
  sourceTz: "America/Denver",
  submissions: 3,
  firstTimeSubmissions: 2,
  goodLeadSubmissions: 1,
  notALeadSubmissions: 0,
  submissionValue: null,
  valuedSubmissions: 0,
  currency: null,
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("CallRail call and form metrics", () => {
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
  const totals = async (q: Pick<MetricQuery, "metrics"> & Partial<MetricQuery>) =>
    (await query(A, brandA, q)).rows[0]?.values;
  const daily = async (key: string, q: Partial<MetricQuery> = {}) =>
    Object.fromEntries(
      (await query(A, brandA, { metrics: [key], granularity: "day", ...q })).rows.map((r) => [
        r.from,
        r.values[key],
      ]),
    );
  const by = async (dimension: string, metrics: string[]) => {
    const result = await query(A, brandA, { metrics, groupBy: dimension });
    return {
      rows: Object.fromEntries(
        result.rows.map((r) => [String(r.dimensions?.[dimension] ?? null), r.values]),
      ),
      warnings: result.warnings,
    };
  };
  const choose = (leadCallRule: LeadCallRule, leadForms: LeadFormRule, leadEvents: string[] = []) =>
    c.tenant.withWorkspace(A, (tx) =>
      tx.update(brands).set({ leadCallRule, leadForms, leadEvents }).where(eq(brands.id, brandA)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_callrail");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conn] of [
      [A, "alpha", brandA, callrailA],
      [B, "bravo", brandB, callrailB],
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
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "callrail",
          externalAccountId: `COM${slug}`,
          name: `${slug} calls`,
        });
        for (const t of ["wh.call_daily", "wh.form_submission_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-02-01', '2026-03-31')`,
          );
        }
        // Synced from March 1 through March 6: a day in that range with no row is 0.
        await tx.insert(syncState).values(
          ["call_daily", "form_submission_daily"].map((stream) => ({
            workspaceId: ws,
            connectionId: conn,
            stream,
            backfilledFrom: "2026-03-01",
            completeThrough: "2026-03-06",
          })),
        );
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(connections).values({
        workspaceId: A,
        id: ga4A,
        brandId: brandA,
        provider: "ga4",
        externalAccountId: "properties/1",
        name: "alpha site",
      });
      await tx.insert(callDaily).values([
        calls(A, callrailA, "2026-03-02"),
        calls(A, callrailA, "2026-03-02", {
          trackerId: T2,
          source: "Direct",
          medium: "Direct",
          campaign: "",
          calls: 2,
          answeredCalls: 1,
          voicemailCalls: 0,
          firstTimeCalls: 1,
          answeredFirstTimeCalls: 0,
          durationSeconds: 100,
          answeredDurationSeconds: 90,
          goodLeadCalls: 0,
          notALeadCalls: 0,
        }),
        calls(A, callrailA, "2026-03-04", {
          callValue: "150.5",
          valuedCalls: 1,
          currency: "USD",
        }),
      ]);
      await tx.insert(callTrackers).values([
        {
          workspaceId: A,
          connectionId: callrailA,
          trackerId: T1,
          name: "Google Ads call extension",
          type: "source",
          sourceType: "google_ad_extension",
          status: "active",
          runId: run,
        },
        {
          workspaceId: A,
          connectionId: callrailA,
          trackerId: T2,
          name: "Website visitors",
          type: "session",
          sourceType: null,
          status: "active",
          runId: run,
        },
      ]);
      await tx.insert(formSubmissionDaily).values([
        forms(A, callrailA, "2026-03-03"),
        forms(A, callrailA, "2026-03-03", {
          formName: "Book a visit",
          source: "Google Ads",
          medium: "CPC",
          submissions: 1,
          firstTimeSubmissions: 1,
          goodLeadSubmissions: 1,
          submissionValue: "40",
          valuedSubmissions: 1,
          currency: "USD",
        }),
      ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(callDaily).values(calls(B, callrailB, "2026-03-02", { calls: 99 })),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("asks every metric for as CallRail's own", () => {
    for (const key of [
      "calls",
      "missed_calls",
      "qualified_calls",
      "call_answer_rate",
      "average_call_duration",
      "call_value",
      "form_submissions",
      "form_submission_value",
    ]) {
      expect(metricSources(key), key).toEqual(["callrail"]);
    }
  });

  it("sums calls by day, 0 on a day synced with none, and no data outside what was synced", async () => {
    const result = await query(A, brandA, {
      metrics: ["calls@callrail"],
      granularity: "day",
      from: "2026-02-27",
    });
    // complete_through is March 6: the rows stop there.
    expect(result.completeThrough).toBe("2026-03-06");
    expect(
      Object.fromEntries(result.rows.map((r) => [r.from, r.values["calls@callrail"]])),
    ).toEqual({
      // Before the history it loaded: no data, not 0.
      "2026-02-27": null,
      "2026-02-28": null,
      "2026-03-01": "0",
      "2026-03-02": "6",
      "2026-03-03": "0",
      "2026-03-04": "4",
      "2026-03-05": "0",
      "2026-03-06": "0",
    });
  });

  it("computes missed calls and the rates from the period's sums", async () => {
    expect(
      await totals({
        metrics: [
          "calls@callrail",
          "answered_calls@callrail",
          "missed_calls@callrail",
          "voicemail_calls@callrail",
          "first_time_calls@callrail",
          "qualified_calls@callrail",
          "call_answer_rate@callrail",
          "call_qualified_rate@callrail",
          "average_call_duration@callrail",
        ],
      }),
    ).toEqual({
      "calls@callrail": "10",
      "answered_calls@callrail": "7",
      "missed_calls@callrail": "3",
      "voicemail_calls@callrail": "2",
      "first_time_calls@callrail": "5",
      "qualified_calls@callrail": "2",
      "call_answer_rate@callrail": "70",
      "call_qualified_rate@callrail": "20",
      // 810 seconds of answered talk time over 7 answered calls.
      "average_call_duration@callrail": "115.7142857142857142857142857142857",
    });
  });

  it("keeps a value null, never 0, on a day no call had one", async () => {
    expect(await daily("call_value@callrail")).toMatchObject({
      "2026-03-02": null,
      "2026-03-03": null,
      "2026-03-04": "150.5",
    });
    expect(await totals({ metrics: ["form_submission_value@callrail"] })).toEqual({
      "form_submission_value@callrail": "40",
    });
  });

  it("splits calls by tracker name and kind, and calls and forms by CallRail's source", async () => {
    const tracker = await by("call.tracker", ["calls@callrail"]);
    expect(tracker.rows).toEqual({
      "Google Ads call extension": { "calls@callrail": "8" },
      "Website visitors": { "calls@callrail": "2" },
    });
    const kind = await by("call.tracker_type", ["calls@callrail"]);
    expect(kind.rows).toEqual({
      session: { "calls@callrail": "2" },
      source: { "calls@callrail": "8" },
    });
    const source = await by("call.source", ["calls@callrail", "form_submissions@callrail"]);
    expect(source.rows).toEqual({
      Direct: { "calls@callrail": "2", "form_submissions@callrail": "0" },
      "Google Ads": { "calls@callrail": "8", "form_submissions@callrail": "1" },
      "Google Organic": { "calls@callrail": "0", "form_submissions@callrail": "3" },
    });
    // A form has no tracker: form submissions don't split by one.
    const formByTracker = await by("call.tracker", ["form_submissions@callrail"]);
    expect(formByTracker.warnings).toContainEqual(
      expect.objectContaining({ code: "not_by_dimension", dimension: "call.tracker" }),
    );
    const name = await by("form.name", ["form_submissions@callrail"]);
    expect(name.rows).toEqual({
      "Book a visit": { "form_submissions@callrail": "1" },
      "Request a quote": { "form_submissions@callrail": "3" },
    });
  });

  it("has no CallRail leads until the brand chooses which calls and forms count", async () => {
    await choose("none", "none", ["generate_lead"]);
    const result = await query(A, brandA, { metrics: ["leads@callrail"] });
    expect(result.rows[0]?.values).toEqual({ "leads@callrail": null });
    expect(result.warnings).toContainEqual(
      expect.objectContaining({
        code: "unbound_metric",
        metric: "leads@callrail",
        reason: expect.stringMatching(/no CallRail outcomes chosen as leads/),
      }),
    );
  });

  it("counts the chosen calls plus the chosen forms as leads@callrail, 0 on a synced day with neither", async () => {
    await choose("first_time_calls", "qualified_submissions", ["generate_lead"]);
    expect(await daily("leads@callrail")).toEqual({
      "2026-03-02": "3", // first-time calls
      "2026-03-03": "2", // qualified submissions
      "2026-03-04": "2",
      "2026-03-05": "0",
      "2026-03-06": "0",
    });
    // CallRail's leads split by its own source, though GA4 events are chosen too.
    const source = await by("call.source", ["leads@callrail"]);
    expect(source.rows).toEqual({
      Direct: { "leads@callrail": "1" },
      "Google Ads": { "leads@callrail": "5" },
      "Google Organic": { "leads@callrail": "1" },
    });
    await choose("qualified_calls", "all_submissions");
    expect(await totals({ metrics: ["leads@callrail"] })).toEqual({ "leads@callrail": "6" });
  });

  it("never adds CallRail's leads to GA4's", async () => {
    await choose("all_calls", "none");
    const ga4 = await query(A, brandA, { metrics: ["leads@ga4"] });
    expect(ga4.rows[0]?.values).toEqual({ "leads@ga4": null });
    expect(ga4.warnings).toContainEqual(
      expect.objectContaining({
        code: "unbound_metric",
        reason: expect.stringMatching(/no lead events chosen/),
      }),
    );
    // A custom metric adding the two is warned of: one lead can be in both.
    expect(overlapOf([["leads@ga4", "leads@callrail"]])).toEqual(["callrail", "ga4"]);
    expect(overlapOf([["leads@callrail", "calls@callrail"]])).toEqual([]);
  });

  it("counts answered first-time calls as leads under that rule, with no warning", async () => {
    await choose("answered_first_time_calls", "none");
    const result = await query(A, brandA, { metrics: ["leads@callrail"], granularity: "day" });
    expect(result.warnings.filter((w) => w.code === "unbound_metric")).toEqual([]);
    expect(
      Object.fromEntries(result.rows.map((r) => [r.from, r.values["leads@callrail"]])),
    ).toEqual({
      // One answered first-time call on each T1 row; the T2 row on March 2 has none.
      "2026-03-02": "1",
      "2026-03-03": "0",
      "2026-03-04": "1",
      "2026-03-05": "0",
      "2026-03-06": "0",
    });
    expect(
      leadsUnboundFor(new Set(["callrail"]), { leadCallRule: "answered_first_time_calls" }),
    ).toBeNull();
  });

  it("binds leads from each source apart, reading only the source a query asks for", () => {
    const resolved = resolveInput("leads", "whole_store", "net", {
      leadEvents: ["generate_lead"],
      leadCallRule: "all_calls",
      leadForms: "all_submissions",
    });
    if (!("bindings" in resolved)) throw new Error("leads unbound");
    expect(resolved.bindings).toHaveLength(4);
    expect(leadBindingsFor(resolved.bindings, new Set(["callrail"]))).toHaveLength(2);
    expect(leadBindingsFor(resolved.bindings, new Set(["ga4"]))).toHaveLength(2);
    expect(leadsUnboundFor(new Set(["ga4"]), { leadCallRule: "all_calls" })).toMatch(
      /no lead events chosen/,
    );
    expect(leadsUnboundFor(new Set(["callrail"]), { leadEvents: ["x"] })).toMatch(/CallRail/);
    expect(leadsUnboundFor(new Set(["meta-ads"]), {})).toBeNull();
  });

  it("shows a workspace only its own calls", async () => {
    await choose("none", "none");
    expect(await totals({ metrics: ["calls@callrail"] })).toEqual({ "calls@callrail": "10" });
    expect((await query(B, brandB, { metrics: ["calls@callrail"] })).rows[0]?.values).toEqual({
      "calls@callrail": "99",
    });
    const leaked = await c.tenant.withWorkspace(A, (tx) =>
      tx.select().from(callDaily).where(eq(callDaily.connectionId, callrailB)),
    );
    expect(leaked).toEqual([]);
  });
});
