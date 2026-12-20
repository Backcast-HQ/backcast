// The CallRail mappings (ADR 0049): a day's counted calls land as they came, with the tracker's
// name and kind in wh.call_trackers (none when CallRail didn't list it), a value only beside a
// currency, form submissions by form name; a restated window replaces what it held, and a renamed
// tracker shows its new name. Every name and number is made up.
import { randomUUID } from "node:crypto";
import {
  brands,
  callDaily,
  callTrackers,
  connect,
  connections,
  formSubmissionDaily,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Denver" };

const callDay = (over: Record<string, unknown> = {}) => ({
  date: "2026-01-10",
  trackerId: "TRK0001",
  source: "Google Paid",
  medium: "cpc",
  campaign: "Spring tune-ups",
  calls: 5,
  answeredCalls: 4,
  voicemailCalls: 1,
  firstTimeCalls: 3,
  answeredFirstTimeCalls: 2,
  durationSeconds: 900,
  answeredDurationSeconds: 840,
  goodLeadCalls: 2,
  notALeadCalls: 1,
  callValue: "350",
  valuedCalls: 2,
  currency: "USD",
  tracker: {
    name: "Google Ads call extension",
    type: "source",
    sourceType: "google_ad_extension",
    status: "active",
  },
  ...over,
});
const formDay = (over: Record<string, unknown> = {}) => ({
  date: "2026-01-10",
  formName: "Request a quote",
  source: "Google Organic",
  medium: "organic",
  campaign: "",
  submissions: 3,
  firstTimeSubmissions: 2,
  goodLeadSubmissions: 1,
  notALeadSubmissions: 1,
  submissionValue: null,
  valuedSubmissions: 0,
  currency: null,
  ...over,
});

describe("CallRail mappings", () => {
  it("is still one stream per provider, table and period", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("lands a day's calls as counted, and the tracker's name and kind in the dimension", () => {
    const parsed = mappings.callDay.parse(callDay());
    const [row] = mappings.callrailCalls.map(parsed, ctx);
    expect(row).toMatchObject({
      date: "2026-01-10",
      trackerId: "TRK0001",
      calls: 5,
      answeredCalls: 4,
      answeredFirstTimeCalls: 2,
      goodLeadCalls: 2,
      callValue: "350",
      currency: "USD",
      sourceTz: "America/Denver",
    });
    expect(mappings.callrailCalls.dimension?.map(parsed, ctx)).toEqual([
      expect.objectContaining({
        trackerId: "TRK0001",
        name: "Google Ads call extension",
        type: "source",
        sourceType: "google_ad_extension",
        status: "active",
      }),
    ]);
  });

  it("names no tracker it wasn't given, and gives a session pool no source type", () => {
    const unlisted = mappings.callDay.parse(callDay({ tracker: null }));
    expect(mappings.callrailCalls.dimension?.map(unlisted, ctx)).toEqual([]);
    const pool = mappings.callDay.parse(
      callDay({
        tracker: { name: "Website pool", type: "session", sourceType: "search", status: "active" },
      }),
    );
    expect(mappings.callrailCalls.dimension?.map(pool, ctx)).toEqual([
      expect.objectContaining({ type: "session", sourceType: null }),
    ]);
  });

  it("lands form submissions by form name, with no value as null", () => {
    const [row] = mappings.callrailForms.map(mappings.formSubmissionDay.parse(formDay()), ctx);
    expect(row).toMatchObject({
      formName: "Request a quote",
      submissions: 3,
      submissionValue: null,
      currency: null,
    });
  });

  it("refuses rows that drifted from the stream's shape", () => {
    for (const bad of [
      callDay({ calls: 0 }),
      callDay({ answeredCalls: 6 }),
      callDay({ answeredFirstTimeCalls: 4 }),
      callDay({ goodLeadCalls: 4, notALeadCalls: 2 }),
      callDay({ callValue: null }),
      callDay({ currency: null }),
      callDay({ tracker: { name: "x", type: "pool", sourceType: null, status: "active" } }),
    ]) {
      expect(mappings.callDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    for (const bad of [
      formDay({ submissions: 0 }),
      formDay({ submissionValue: "10" }),
      formDay({ goodLeadSubmissions: 3, notALeadSubmissions: 1 }),
    ]) {
      expect(mappings.formSubmissionDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("CallRail mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const landAndLoad = async (
    stream: string,
    key: string[],
    rows: object[],
    w: { from: string; to: string },
  ) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, w, rows as never);
    const load = mappings.windowLoaderFor("callrail", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: w,
      runId: randomUUID(),
      sourceTz: "America/Denver",
    });
  };
  const select = <T extends Parameters<Connection["tenant"]["withWorkspace"]>[1]>(fn: T) =>
    c.tenant.withWorkspace(ws, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_callrail_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/Denver",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: ws,
        id: conn,
        brandId: brand,
        provider: "callrail",
        externalAccountId: "COM0001",
        name: "Example HVAC",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  const CALL_KEY = ["trackerId", "source", "medium", "campaign"];

  it("loads calls and their trackers, and a restated window replaces them with new scores", async () => {
    expect(
      await landAndLoad(
        "call_daily",
        CALL_KEY,
        [
          callDay({ date: "2026-01-09" }),
          callDay(),
          callDay({ trackerId: "TRK0002", tracker: null, source: "Direct", medium: "direct" }),
        ],
        { from: "2026-01-01", to: "2026-01-31" },
      ),
    ).toBe(3);
    // A team scored a call and renamed the number since.
    await landAndLoad(
      "call_daily",
      CALL_KEY,
      [
        callDay({
          goodLeadCalls: 3,
          tracker: {
            name: "Ads call extension",
            type: "source",
            sourceType: "google_ad_extension",
            status: "active",
          },
        }),
      ],
      { from: "2026-01-10", to: "2026-01-31" },
    );
    const rows = await select((tx) =>
      tx
        .select({
          date: callDaily.date,
          tracker: callDaily.trackerId,
          good: callDaily.goodLeadCalls,
        })
        .from(callDaily)
        .orderBy(asc(callDaily.date), asc(callDaily.trackerId)),
    );
    expect(rows).toEqual([
      { date: "2026-01-09", tracker: "TRK0001", good: 2 },
      { date: "2026-01-10", tracker: "TRK0001", good: 3 },
    ]);
    const trackers = await select((tx) =>
      tx.select({ id: callTrackers.trackerId, name: callTrackers.name }).from(callTrackers),
    );
    expect(trackers).toEqual([{ id: "TRK0001", name: "Ads call extension" }]);
  });

  it("loads form submissions", async () => {
    await landAndLoad(
      "form_submission_daily",
      ["formName", "source", "medium", "campaign"],
      [
        formDay(),
        formDay({ formName: "", submissionValue: "120", valuedSubmissions: 1, currency: "USD" }),
      ],
      { from: "2026-01-01", to: "2026-01-31" },
    );
    const rows = await select((tx) =>
      tx
        .select({ form: formSubmissionDaily.formName, value: formSubmissionDaily.submissionValue })
        .from(formSubmissionDaily)
        .orderBy(asc(formSubmissionDaily.formName)),
    );
    expect(rows).toEqual([
      { form: "", value: "120.000000" },
      { form: "Request a quote", value: null },
    ]);
  });
});
