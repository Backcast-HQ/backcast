import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, describe, expect, it } from "vitest";
import {
  CALL_FIELDS,
  callrailError,
  CLOCK,
  connector,
  firstKeptDay,
  instantOf,
  keptWindow,
  readCalls,
  readForms,
  valueOf,
  windowParams,
  type Config,
} from "../src/index.ts";
import recorded from "./fixtures/recordings.json";
import { type CallRailFixtures, replayCallRail, type Seen } from "./replay.ts";

const fixtures = recorded as unknown as CallRailFixtures;
const ACC = "ACC0000000000000000000000000000a1";
const HVAC = "COM0000000000000000000000000000c1";
const T1 = "TRK0000000000000000000000000000t1";
const CONFIG: Config = { accountId: ACC, companyId: HVAC, currency: "USD" };
const NOW = new Date("2026-12-20T18:00:00Z");

beforeAll(() => {
  CLOCK.now = () => NOW;
});

function ctx(
  opts: {
    fixtures?: CallRailFixtures;
    seen?: Seen[];
    maxPage?: number;
    config?: Partial<Config>;
    key?: string;
    failures?: Parameters<typeof replayCallRail>[3];
    http?: (req: Request) => Promise<Response>;
  } = {},
) {
  return testContext({
    config: { ...CONFIG, ...opts.config },
    credentials: { apiKey: opts.key ?? fixtures.key },
    http:
      opts.http ??
      replayCallRail(opts.fixtures ?? fixtures, opts.seen ?? [], opts.maxPage, opts.failures),
    accountTimeZone: "America/Denver",
  });
}

/** The fixtures with these calls (and submissions) in place of the recorded ones. */
function withCalls(
  calls: Record<string, unknown>[],
  forms: Record<string, unknown>[] = [],
): CallRailFixtures {
  return { ...fixtures, calls: { [ACC]: calls }, form_submissions: { [ACC]: forms } };
}

const call = (over: Record<string, unknown> = {}) => ({
  id: "CAL1",
  answered: true,
  direction: "inbound",
  duration: 120,
  voicemail: false,
  start_time: "2026-11-10T10:00:00.000-07:00",
  customer_name: "Pat Example",
  customer_phone_number: "+17205550123",
  recording: "https://app.callrail.com/calls/recording/example",
  first_call: true,
  source: "Google Ads",
  medium: "CPC",
  campaign: "Spring tune-ups",
  tracker_id: T1,
  company_id: HVAC,
  lead_status: null,
  value: null,
  ...over,
});

const form = (over: Record<string, unknown> = {}) => ({
  id: "FRM1",
  company_id: HVAC,
  person_id: "PER1",
  form_data: { email: "pat@example.com" },
  form_url: "https://example.com/contact?email=pat%40example.com",
  customer_email: "pat@example.com",
  customer_name: "Pat Example",
  submitted_at: "2026-11-10T10:00:00.000-07:00",
  first_form: true,
  form_name: "Request a quote",
  source: "Google Organic",
  medium: "Organic",
  campaign: null,
  lead_status: null,
  value: null,
  ...over,
});

describe("reading calls", () => {
  it("counts a day's inbound calls by tracker, source, medium and campaign, with the tracker's name", async () => {
    const rows = await readCalls(
      ctx({
        fixtures: withCalls([
          call({ id: "1", lead_status: "good_lead", value: 150 }),
          call({ id: "2", answered: false, voicemail: true, duration: 20 }),
          call({ id: "3", lead_status: "not_a_lead", value: "275.50" }),
          call({ id: "4", lead_status: "previously_marked_good_lead", first_call: false }),
          call({ id: "5", campaign: null, source: null, medium: null, tracker_id: null }),
        ]),
      }),
      { from: "2026-11-10", to: "2026-11-10" },
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.trackerId === T1)).toEqual({
      date: "2026-11-10",
      trackerId: T1,
      source: "Google Ads",
      medium: "CPC",
      campaign: "Spring tune-ups",
      calls: 4,
      answeredCalls: 3,
      voicemailCalls: 1,
      firstTimeCalls: 3,
      // Calls 1 and 3: answered first calls. Call 2 was a first call, missed; call 4 answered, not a first.
      answeredFirstTimeCalls: 2,
      durationSeconds: 380,
      answeredDurationSeconds: 360,
      goodLeadCalls: 1,
      // previously_marked_good_lead counts as neither.
      notALeadCalls: 1,
      callValue: "425.5",
      valuedCalls: 2,
      currency: "USD",
      tracker: {
        name: "Google Ads call extension",
        type: "source",
        sourceType: "google_ad_extension",
        status: "active",
      },
    });
    // No tracker, source, medium or campaign is '' and names no tracker; no value is null.
    expect(rows.find((r) => r.trackerId === "")).toMatchObject({
      source: "",
      medium: "",
      campaign: "",
      calls: 1,
      callValue: null,
      currency: null,
      tracker: null,
    });
  });

  it("leaves out outbound calls and calls marked spam", async () => {
    const rows = await readCalls(
      ctx({
        fixtures: withCalls([
          call({ id: "1" }),
          call({ id: "2", direction: "outbound" }),
          call({ id: "3", spam: true }),
        ]),
      }),
      { from: "2026-11-10", to: "2026-11-10" },
    );
    expect(rows.map((r) => r.calls)).toEqual([1]);
  });

  it("buckets each call on the brand's day from its instant, across a change of offset", async () => {
    const rows = await readCalls(
      ctx({
        fixtures: withCalls([
          // 23:30 in Denver on November 1 is November 2 in UTC.
          call({ id: "1", start_time: "2026-11-02T06:30:00.000Z" }),
          // Just after midnight in Denver, sent with CallRail's offset.
          call({ id: "2", start_time: "2026-11-02T00:05:00.000-07:00" }),
          // The day before the window, though it's the window's first day in UTC.
          call({ id: "3", start_time: "2026-10-31T23:59:00.000-06:00" }),
        ]),
      }),
      { from: "2026-11-01", to: "2026-11-02" },
    );
    expect(rows.map((r) => [r.date, r.calls]).sort()).toEqual([
      ["2026-11-01", 1],
      ["2026-11-02", 1],
    ]);
  });

  it("asks only for the fields it counts, by the window's brand days with offsets, 250 a page", async () => {
    const seen: Seen[] = [];
    await readCalls(ctx({ seen }), { from: "2026-11-01", to: "2026-11-30" });
    const calls = seen.filter((s) => s.path.endsWith("/calls.json"));
    expect(calls[0]?.params).toMatchObject({
      company_id: HVAC,
      start_date: "2026-11-01T00:00:00-06:00",
      end_date: "2026-11-30T23:59:59-07:00",
      fields: CALL_FIELDS.join(","),
      relative_pagination: "true",
      per_page: "250",
    });
    expect(CALL_FIELDS).not.toContain("customer_phone_number");
    expect(CALL_FIELDS).not.toContain("gclid");
  });

  it("follows relative pages to the end, with the same counts as one page", async () => {
    const seen: Seen[] = [];
    const window = { from: "2026-10-01", to: "2026-12-19" };
    const paged = await readCalls(ctx({ seen, maxPage: 7 }), window);
    const whole = await readCalls(ctx(), window);
    const pages = seen.filter((s) => s.path.endsWith("/calls.json"));
    expect(pages.length).toBeGreaterThan(5);
    expect(pages.slice(1).every((p) => p.params.offset !== undefined)).toBe(true);
    const total = (rows: typeof whole) => rows.reduce((n, r) => n + r.calls, 0);
    expect(total(paged)).toBe(total(whole));
    expect(total(whole)).toBeGreaterThan(100);
  });

  it("refuses a next page on another host", async () => {
    const http = async () =>
      Response.json({
        has_next_page: true,
        next_page: "https://api.callrail.example/v3/a/x/calls.json?offset=250",
        calls: [],
      });
    const replay = replayCallRail(fixtures);
    await expect(
      readCalls(
        ctx({
          http: (req) => (new URL(req.url).pathname.endsWith("/calls.json") ? http() : replay(req)),
        }),
        { from: "2026-11-01", to: "2026-11-02" },
      ),
    ).rejects.toThrow(/another host/);
  });

  it("keeps no caller's number, name, recording or form field in a row or a log", async () => {
    const c = ctx();
    const window = { from: "2026-10-01", to: "2026-12-19" };
    const text = JSON.stringify([await readCalls(c, window), await readForms(c, window), c.logs]);
    for (const personal of [
      "+1720",
      "+1303",
      "Pat Example",
      "pat@example.com",
      "recording",
      "gclid",
      "PER0",
      "example.com/contact",
    ]) {
      expect(text).not.toContain(personal);
    }
  });

  it("reads nothing older than CallRail's 25 months, and cuts a window that reaches past them", async () => {
    expect(firstKeptDay("2026-12-20")).toBe("2024-11-21");
    expect(firstKeptDay("2027-03-31")).toBe("2025-03-01");
    expect(keptWindow({ from: "2024-10-01", to: "2024-11-20" }, "America/Denver", NOW)).toBeNull();
    expect(keptWindow({ from: "2024-11-01", to: "2024-12-31" }, "America/Denver", NOW)).toEqual({
      from: "2024-11-21",
      to: "2024-12-31",
    });
    const seen: Seen[] = [];
    expect(await readCalls(ctx({ seen }), { from: "2024-10-01", to: "2024-10-31" })).toEqual([]);
    expect(seen.some((s) => s.path.endsWith("/calls.json"))).toBe(false);
  });
});

describe("reading form submissions", () => {
  it("counts a day's submissions by form name, source, medium and campaign", async () => {
    const rows = await readForms(
      ctx({
        fixtures: withCalls(
          [],
          [
            form({ id: "1", lead_status: "good_lead", value: "95.00" }),
            form({ id: "2", first_form: false, lead_status: "not_a_lead" }),
            form({ id: "3", form_name: null }),
            form({ id: "4", spam: true }),
          ],
        ),
      }),
      { from: "2026-11-10", to: "2026-11-10" },
    );
    expect(rows.find((r) => r.formName === "Request a quote")).toEqual({
      date: "2026-11-10",
      formName: "Request a quote",
      source: "Google Organic",
      medium: "Organic",
      campaign: "",
      submissions: 2,
      firstTimeSubmissions: 1,
      goodLeadSubmissions: 1,
      notALeadSubmissions: 1,
      submissionValue: "95.00",
      valuedSubmissions: 1,
      currency: "USD",
    });
    expect(rows.find((r) => r.formName === "")?.submissions).toBe(1);
  });

  it("reads a submission time with no offset in the company's zone", async () => {
    const rows = await readForms(
      ctx({ fixtures: withCalls([], [form({ submitted_at: "2026-11-10T23:30:00" })]) }),
      { from: "2026-11-10", to: "2026-11-10" },
    );
    expect(rows.map((r) => r.date)).toEqual(["2026-11-10"]);
    expect(instantOf("2026-11-10T23:30:00", "x", "America/Denver")).toBe(
      "2026-11-11T06:30:00.000Z",
    );
    expect(() => instantOf("2026-11-10T23:30:00", "x", null)).toThrow(PermanentError);
  });

  it("stops paging once the newest-first list passes the window, whether or not dates are applied", async () => {
    const seen: Seen[] = [];
    const replay = replayCallRail(fixtures, seen, 5);
    // A server that ignores the date filter and lists everything, newest first.
    const ignoring = (req: Request) => {
      const url = new URL(req.url);
      url.searchParams.delete("start_date");
      url.searchParams.delete("end_date");
      return replay(new Request(url, { headers: req.headers }));
    };
    const window = { from: "2026-12-10", to: "2026-12-15" };
    const filtered = await readForms(ctx({ maxPage: 5 }), window);
    const unfiltered = await readForms(ctx({ http: ignoring }), window);
    expect(unfiltered).toEqual(filtered);
    expect(filtered.length).toBeGreaterThan(0);
    const pages = seen.filter((s) => s.path.endsWith("/form_submissions.json"));
    expect(pages[0]?.params).toMatchObject({ sort: "submitted_at", order: "desc" });
    // 72 submissions at 5 a page would be 15 pages; it stopped well before.
    expect(pages.length).toBeLessThan(8);
  });
});

describe("the connection", () => {
  it("lists every company the key reaches, each with its account, no zone and no currency", async () => {
    const listed = await connector.listAccounts?.(ctx());
    expect(listed).toEqual([
      {
        id: HVAC,
        name: "Example HVAC",
        timeZone: null,
        currency: null,
        parentId: ACC,
      },
      {
        id: "COM0000000000000000000000000000c2",
        name: "Example Dental (disabled)",
        timeZone: null,
        currency: null,
        parentId: ACC,
      },
    ]);
  });

  it("fails a run whose key can't see the connection's company, saying so", async () => {
    await expect(
      readCalls(ctx({ config: { companyId: "COM0000000000000000000000000000zz" } }), {
        from: "2026-11-01",
        to: "2026-11-02",
      }),
    ).rejects.toThrow(/can't see company/);
    await expect(connector.check(ctx({ config: { accountId: "ACCother" } }))).rejects.toThrow(
      /can't see company/,
    );
  });

  it("sorts CallRail's failures into the SDK's errors", async () => {
    await expect(connector.check(ctx({ key: "not-the-key" }))).rejects.toBeInstanceOf(
      ReauthRequiredError,
    );
    expect(callrailError(403, '{"error":"API access disabled"}', null)).toBeInstanceOf(
      AccessDeniedError,
    );
    const limited = callrailError(429, "{}", "120");
    expect(limited).toBeInstanceOf(RateLimitedError);
    expect((limited as RateLimitedError).retryAfterSeconds).toBe(120);
    await expect(
      readCalls(
        ctx({
          failures: {
            [`/v3/a/${ACC}/calls.json`]: { status: 429, body: { error: "Rate limited" } },
          },
        }),
        { from: "2026-11-01", to: "2026-11-02" },
      ),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("sends the key in CallRail's header and never logs it", async () => {
    const c = ctx();
    let header = "";
    const replay = replayCallRail(fixtures);
    await readCalls(
      {
        ...c,
        http: (req) => {
          header = req.headers.get("Authorization") ?? "";
          return replay(req);
        },
      },
      { from: "2026-11-01", to: "2026-11-02" },
    );
    expect(header).toBe(`Token token="${fixtures.key}"`);
    expect(JSON.stringify(c.logs)).not.toContain(fixtures.key);
  });
});

describe("values and times", () => {
  it("reads a value as an exact decimal, and nothing else as one", () => {
    expect(valueOf(150)).toBe("150");
    expect(valueOf("1.00")).toBe("1.00");
    expect(valueOf("$12.5")).toBe("12.5");
    expect(valueOf(null)).toBeNull();
    expect(valueOf("")).toBeNull();
    expect(valueOf("about ten")).toBeNull();
    expect(valueOf(Number.NaN)).toBeNull();
  });

  it("asks by the brand's day edges in its zone's offset on each day", () => {
    expect(windowParams({ from: "2026-03-08", to: "2026-03-08" }, "America/Denver")).toEqual({
      start_date: "2026-03-08T00:00:00-07:00",
      end_date: "2026-03-08T23:59:59-06:00",
    });
    expect(windowParams({ from: "2026-07-01", to: "2026-07-01" }, "Asia/Kolkata")).toEqual({
      start_date: "2026-07-01T00:00:00+05:30",
      end_date: "2026-07-01T23:59:59+05:30",
    });
  });
});
