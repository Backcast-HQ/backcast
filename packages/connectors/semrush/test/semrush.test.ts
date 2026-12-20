// The Semrush connector's own behavior: how requests are built and what they cost, the unit
// balance checked before a read spends anything, Semrush's report text and error strings, complete
// months only, Position Tracking's maps, and what a key without the access says. Domains and the key
// are made up.
import { MemoryDestination, testContext } from "@backcast/connectors-sdk/testing";
import {
  PermanentError,
  QuotaExhaustedError,
  ReauthRequiredError,
  runSync,
} from "@backcast/connectors-sdk";
import { beforeEach, describe, expect, it } from "vitest";
import { parseReport, semrushError, semrushErrorCode, textReport } from "../src/client.ts";
import {
  connector,
  normalizeDomain,
  resetHistoryCache,
  unitEstimate,
  type Config,
} from "../src/index.ts";
import {
  backlinkMonths,
  completeMonths,
  decimalText,
  domainMonths,
  floatDecimal,
  keywordDays,
  monthsSpanned,
} from "../src/rows.ts";
import recordings from "./fixtures/recordings.json";
import { replaySemrush, type SemrushRecording } from "./replay.ts";

const KEY = "0123456789abcdef0123456789abcdef";
const all = recordings as SemrushRecording[];
const config: Config = { domain: "example.com", market: "us", competitors: ["rival.example"] };

/** The recordings, with every request seen and the balance replaced where asked. */
function server(opts: { balance?: string; without?: (r: SemrushRecording) => boolean } = {}) {
  const seen: URL[] = [];
  const recs = all
    .filter((r) => !opts.without?.(r))
    .map((r) =>
      opts.balance !== undefined && r.path.endsWith("countapiunits.html")
        ? { ...r, text: opts.balance }
        : r,
    );
  const replay = replaySemrush(recs);
  return {
    seen,
    http: (req: Request) => {
      seen.push(new URL(req.url));
      return replay(req);
    },
  };
}

const ctxWith = (http: (req: Request) => Promise<Response>, over: Partial<Config> = {}) =>
  testContext({
    config: { ...config, ...over },
    credentials: { apiKey: KEY },
    http,
    accountTimeZone: "UTC",
  });

const sync = (stream: string, ctx: ReturnType<typeof ctxWith>, today = "2026-12-07") =>
  runSync(connector, stream, ctx, new MemoryDestination(), {
    today,
    mode: "incremental",
    state: null,
    now: () => `${today}T12:00:00.000Z`,
    sleep: async () => {},
  });

beforeEach(() => resetHistoryCache());

describe("Semrush's report text", () => {
  it("parses a header and lines split by semicolons, quoted or not, with CRLF and blank lines", () => {
    expect(
      parseReport('Date;"Organic Keywords"\r\n20261115;"1200"\r\n\r\n20261015;1185\n'),
    ).toEqual([
      { Date: "20261115", "Organic Keywords": "1200" },
      { Date: "20261015", "Organic Keywords": "1185" },
    ]);
    expect(parseReport("")).toEqual([]);
  });

  it("reads the code of an error string, and nothing from a report", () => {
    expect(semrushErrorCode("ERROR 50 :: NOTHING FOUND")).toBe(50);
    expect(semrushErrorCode("  ERROR 132 :: API UNITS BALANCE IS ZERO\n")).toBe(132);
    expect(semrushErrorCode("Date;Organic Keywords")).toBeNull();
    expect(semrushErrorCode("ERROR :: no code")).toBeNull();
  });

  it("sorts each error into what the sync should do, in words that say what's missing", () => {
    expect(semrushError(120, "x")).toBeInstanceOf(ReauthRequiredError);
    expect(semrushError(130, "x").message).toMatch(/no API access.*Business plan/);
    expect(semrushError(132, "x")).toBeInstanceOf(QuotaExhaustedError);
    expect(semrushError(133, "the figures").message).toMatch(/can't read this market's database/);
    expect(semrushError(9999, "x")).toBeInstanceOf(PermanentError);
  });

  it("reads Semrush's 'nothing found' as no rows, not an error", async () => {
    const http = async () => new Response("ERROR 50 :: NOTHING FOUND");
    const rows = await textReport(
      { credentials: { apiKey: KEY }, http, signal: new AbortController().signal },
      new URL("https://api.semrush.com/"),
      "x",
    );
    expect(rows).toEqual([]);
  });

  it("keeps exact decimals and says null where Semrush gave none", () => {
    expect(decimalText("2310.50")).toBe("2310.5");
    expect(decimalText("95")).toBe("95");
    expect(decimalText("")).toBeNull();
    expect(decimalText("-1")).toBeNull();
    expect(decimalText("1e5")).toBeNull();
    expect(floatDecimal(10.851599999999999)).toBe("10.8516");
    expect(floatDecimal(-1)).toBeNull();
  });
});

describe("domains", () => {
  it("normalizes what people paste, and refuses what isn't a domain", () => {
    expect(normalizeDomain("https://www.Example.com/shop?x=1")).toBe("example.com");
    expect(normalizeDomain("shop.example.co.uk:443")).toBe("shop.example.co.uk");
    expect(normalizeDomain("example.com.")).toBe("example.com");
    for (const bad of [
      "",
      "localhost",
      "192.168.0.1",
      "-bad.example",
      "ex ample.com",
      "a".repeat(300),
    ]) {
      expect(normalizeDomain(bad), bad).toBeNull();
    }
  });
});

describe("months", () => {
  it("writes only the months a window wholly reaches", () => {
    expect([...completeMonths({ from: "2026-11-01", to: "2026-12-06" })]).toEqual(["2026-11-01"]);
    expect([...completeMonths({ from: "2026-09-01", to: "2026-10-31" })]).toEqual([
      "2026-09-01",
      "2026-10-01",
    ]);
    expect([...completeMonths({ from: "2026-12-01", to: "2026-12-30" })]).toEqual([]);
    expect(monthsSpanned("2026-11-01", "2026-12-19")).toBe(2);
  });

  it("dates each domain history line on its month's 1st", () => {
    const rows = domainMonths(
      parseReport(
        "Date;Organic Keywords;Organic Traffic;Organic Cost;Adwords Keywords;Adwords Traffic;Adwords Cost\n20261215;1;2;3;4;5;6\n20261115;1200;4837;2400;12;80;95\n",
      ),
      { domain: "example.com", market: "us", role: "own", months: new Set(["2026-11-01"]) },
    );
    expect(rows).toEqual([
      {
        date: "2026-11-01",
        domain: "example.com",
        market: "us",
        role: "own",
        organicKeywords: 1200,
        organicTraffic: 4837,
        organicTrafficCost: "2400",
        paidKeywords: 12,
        paidTraffic: 80,
        paidTrafficCost: "95",
      },
    ]);
  });

  it("takes each month's latest backlink point as the month's profile", () => {
    const ts = (day: string) => String(Date.parse(`${day}T00:00:00Z`) / 1000);
    const rows = backlinkMonths(
      parseReport(
        `date;backlinks_num;domains_num;score\n${ts("2026-11-30")};9100;410;38\n${ts("2026-11-23")};9050;405;37\n${ts("2026-10-26")};8900;400;36\n`,
      ),
      { domain: "example.com", role: "own", months: new Set(["2026-11-01", "2026-10-01"]) },
    );
    expect(rows).toEqual([
      {
        date: "2026-11-01",
        domain: "example.com",
        role: "own",
        backlinks: 9100,
        referringDomains: 410,
        authorityScore: 38,
      },
      {
        date: "2026-10-01",
        domain: "example.com",
        role: "own",
        backlinks: 8900,
        referringDomains: 400,
        authorityScore: 36,
      },
    ]);
  });
});

describe("Position Tracking's report", () => {
  const report = all.find((r) => r.path.includes("/reports/v1/"))?.json;

  it("lands each keyword on each day Semrush checked, inside the window only", () => {
    const { rows, keywords } = keywordDays(report, {
      trackingId: "1000001_20001",
      from: "2026-12-01",
      to: "2026-12-05",
    });
    expect(keywords).toBe(3);
    // The 3rd wasn't checked: no row, never a carried-forward day.
    expect([...new Set(rows.map((r) => r.date))]).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-04",
      "2026-12-05",
    ]);
    const wool = rows.find((r) => r.keyword === "wool socks" && r.date === "2026-12-01");
    expect(wool).toMatchObject({
      tags: ["socks"],
      searchVolume: 2400,
      landingUrl: "https://example.com/socks",
    });
    expect(wool?.position).toBeGreaterThanOrEqual(4);
  });

  it("keeps a keyword outside the top 100 as no position, with Semrush's own zero visibility", () => {
    const { rows } = keywordDays(report, {
      trackingId: "1000001_20001",
      from: "2026-12-01",
      to: "2026-12-01",
    });
    expect(rows.find((r) => r.keyword === "gift socks")).toMatchObject({
      position: null,
      visibility: "0",
      landingUrl: null,
      tags: [],
    });
  });

  it("refuses a page that isn't the report", () => {
    expect(() =>
      keywordDays("nope", { trackingId: "1_2", from: "2026-12-01", to: "2026-12-01" }),
    ).toThrow();
  });
});

describe("reads", () => {
  it("asks for the own domain and each competitor in the connection's market, a page of months each", async () => {
    const s = server();
    const ctx = ctxWith(s.http);
    const result = await sync("domain_monthly", ctx);
    expect(result.error).toBeUndefined();
    const reports = s.seen.filter((u) => u.searchParams.get("type") === "domain_rank_history");
    expect(reports.map((u) => u.searchParams.get("domain"))).toEqual([
      "example.com",
      "rival.example",
    ]);
    for (const u of reports) {
      expect(u.searchParams.get("database")).toBe("us");
      expect(u.searchParams.get("export_columns")).toBe("Dt,Or,Ot,Oc,Ad,At,Ac");
      expect(u.searchParams.get("display_sort")).toBe("dt_desc");
      expect(Number(u.searchParams.get("display_limit"))).toBeGreaterThanOrEqual(3);
    }
    // The balance is read (free) before anything is bought.
    expect(s.seen[0]?.pathname).toBe("/users/countapiunits.html");
    // Spend is logged; the key never is.
    expect(ctx.logs.some((l) => l.message === "semrush units spent")).toBe(true);
    expect(JSON.stringify(ctx.logs)).not.toContain(KEY);
  });

  it("pages backlink history back to the window, and a backfill pages on without buying lines again", async () => {
    const s = server();
    const ctx = ctxWith(s.http, { competitors: [] });
    const dest = new MemoryDestination();
    const base = {
      today: "2026-12-07",
      now: () => "2026-12-07T12:00:00.000Z",
      sleep: async () => {},
    };
    const inc = await runSync(connector, "backlinks_monthly", ctx, dest, {
      ...base,
      mode: "incremental",
      state: null,
    });
    expect(inc.error).toBeUndefined();
    const pages = () =>
      s.seen
        .filter((u) => u.searchParams.get("type") === "backlinks_historical")
        .map((u) => [
          Number(u.searchParams.get("display_offset") ?? 0),
          Number(u.searchParams.get("display_limit")),
        ]);
    const first = pages();
    // Weekly points: more than one page reaches back to November 1.
    expect(first.length).toBeGreaterThan(1);
    await runSync(connector, "backlinks_monthly", ctx, dest, {
      ...base,
      mode: "backfill",
      state: inc.state,
    });
    const after = pages().slice(first.length);
    // Each later page starts where the last one ended: no line is bought twice.
    const ends = [...first, ...after].map(([o, l]) => [o, (l ?? 0) - (o ?? 0)] as const);
    for (let i = 1; i < ends.length; i++) {
      const [offset] = ends[i] ?? [0];
      const [prevOffset, prevSize] = ends[i - 1] ?? [0, 0];
      expect(offset).toBe((prevOffset ?? 0) + (prevSize ?? 0));
    }
    const rows = dest.rows(ctx.connectionId, "backlinks_monthly") as { date: string }[];
    expect(rows.every((r) => r.date.endsWith("-01"))).toBe(true);
    expect(rows.some((r) => r.date === "2026-11-01")).toBe(true);
    expect(rows.some((r) => r.date === "2026-12-01")).toBe(false);
  });

  it("doesn't start a read the key's units can't pay for, and buys nothing", async () => {
    const s = server({ balance: "25" });
    const result = await sync("domain_monthly", ctxWith(s.http));
    expect(result.error).toBeInstanceOf(QuotaExhaustedError);
    expect(result.state.status).toBe("quota_exhausted");
    expect(s.seen.every((u) => u.pathname === "/users/countapiunits.html")).toBe(true);
  });

  it("reads only the tracking campaigns of the connection's domain, over the window's days", async () => {
    const s = server();
    const result = await sync("position_tracking", ctxWith(s.http));
    expect(result.error).toBeUndefined();
    const reports = s.seen.filter((u) => u.pathname.startsWith("/reports/v1/projects/"));
    expect(reports.map((u) => u.pathname)).toEqual([
      "/reports/v1/projects/1000001_20001/tracking/",
    ]);
    expect(reports[0]?.searchParams.get("date_begin")).toBe("20261103");
    expect(reports[0]?.searchParams.get("date_end")).toBe("20261207");
    // Only the project tracking this domain has its campaigns listed.
    expect(
      s.seen.filter((u) => u.pathname.endsWith("/tracking/campaigns")).map((u) => u.pathname),
    ).toEqual(["/management/v1/projects/1000001/tracking/campaigns"]);
  });

  it("says Position Tracking isn't set up for the domain, never shows it as no rankings", async () => {
    const s = server();
    const result = await sync("position_tracking", ctxWith(s.http, { domain: "other.example" }));
    expect(result.error).toBeInstanceOf(PermanentError);
    expect(String(result.error)).toMatch(
      /No Position Tracking campaign.*Domain and backlink figures keep syncing/,
    );
    expect(s.seen.some((u) => u.pathname.startsWith("/reports/"))).toBe(false);
  });

  it("refuses a key Semrush doesn't know as a fresh login, and a plan without the API in words", async () => {
    const refusing = (text: string) => async () => new Response(text);
    const bad = await sync("domain_monthly", ctxWith(refusing("ERROR 120 :: WRONG KEY - ID PAIR")));
    expect(bad.error).toBeInstanceOf(ReauthRequiredError);
    expect(await connector.check(ctxWith(refusing("ERROR 130 :: API DISABLED")))).toEqual({
      ok: false,
      reason: expect.stringMatching(/no API access/),
    });
    expect(await connector.check(ctxWith(refusing("0")))).toEqual({
      ok: false,
      reason: expect.stringMatching(/no API units left/),
    });
  });
});

describe("accounts and estimates", () => {
  it("lists each project's domain once, named with the project", async () => {
    const s = server();
    const accounts = await connector.listAccounts?.({
      credentials: { apiKey: KEY },
      http: s.http,
      log: () => {},
      signal: new AbortController().signal,
      reportUsage: () => {},
    });
    expect(accounts).toEqual([
      { id: "example.com", name: "example.com (Example store)", timeZone: "UTC", currency: "USD" },
      { id: "other.example", name: "other.example (Other site)", timeZone: "UTC", currency: "USD" },
    ]);
  });

  it("estimates a week's units and history's from domains and tracked keywords", () => {
    expect(unitEstimate({ domains: 6, keywords: 0, projects: 0 })).toEqual({
      weekly: 600,
      history: 3900,
    });
    expect(unitEstimate({ domains: 1, keywords: 120, projects: 1 }).weekly).toBe(100 + 200 + 12000);
  });
});
