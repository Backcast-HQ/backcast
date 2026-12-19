import {
  AccessDeniedError,
  discoverAccounts,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  amount,
  cellReader,
  connector,
  currencyOf,
  HISTORY_START,
  ianaZone,
  listColumns,
  mntnError,
  readDays,
  readRow,
  spans,
  toCampaignRows,
  wholeCount,
  type CampaignRow,
} from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type MntnRecording, replayMntn } from "./replay.ts";

const all = recordings as MntnRecording[];
const KEY = "demo-mntn-key";
/** An advertiser whose column list offers no clicks: CTV only. */
const CTV_KEY = "demo-mntn-ctv-key";

function context(
  http: (req: Request) => Promise<Response> = replayMntn(all),
  apiKey = KEY,
  advertiserId = apiKey === KEY ? "12345" : "12346",
) {
  return testContext({ config: { advertiserId }, credentials: { apiKey }, http });
}

function watching(http: (req: Request) => Promise<Response>) {
  const seen: Request[] = [];
  return {
    seen,
    http: (req: Request) => {
      seen.push(req.clone());
      return http(req);
    },
  };
}

const [stream] = connector.streams;
if (!stream) throw new Error("no stream");

async function read(ctx: ReturnType<typeof context>, from: string, to: string) {
  const result = await stream?.read(ctx, {
    window: { from, to },
    state: null,
    mode: "incremental",
  });
  return (result?.rows ?? []) as CampaignRow[];
}

const refused = async () =>
  Response.json(
    {
      type: "https://api3.mntn.com/problems/authorization-error",
      title: "Invalid API Key",
      status: 401,
      detail: `The provided API key '${KEY.slice(0, 6)}...' is not valid`,
      errorCode: "INVALID_API_KEY",
    },
    { status: 401, headers: { "content-type": "application/problem+json" } },
  );

describe("the advertiser", () => {
  it("lists the one advertiser a key reaches, with its zone and currency", async () => {
    expect(await discoverAccounts(connector, context())).toEqual({
      accounts: [
        { id: "12345", name: "Demo Advertiser", timeZone: "America/New_York", currency: "USD" },
      ],
      rejected: [],
    });
  });

  it("reads a Windows zone name as the IANA zone it means", async () => {
    const accounts = await connector.listAccounts?.(context(replayMntn(all), CTV_KEY));
    expect(accounts).toEqual([
      {
        id: "12346",
        name: "Demo CTV Advertiser",
        timeZone: "America/Los_Angeles",
        currency: "USD",
      },
    ]);
  });

  it("sends the key in a POST body, never a report's URL", async () => {
    const { seen, http } = watching(replayMntn(all));
    await connector.listAccounts?.(context(http));
    const [req] = seen;
    expect(req?.method).toBe("POST");
    expect(req?.url).toBe("https://api3.mountain.com/apidata");
    const body = (await req?.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ key: KEY, format: "json", begin: HISTORY_START });
    expect(body.data).toEqual([
      "advertiserinfo.id",
      "advertiserinfo.name",
      "advertiserinfo.currency",
      "advertiserinfo.timezone",
    ]);
  });

  it("asks for a new key when MNTN refuses it, without repeating the key", async () => {
    const error = await connector.listAccounts?.(context(refused)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect((error as Error).message).toContain("Invalid API Key (INVALID_API_KEY)");
    expect((error as Error).message).not.toContain(KEY.slice(0, 6));
    expect(await connector.check(context(refused))).toEqual({
      ok: false,
      reason: expect.stringContaining("Invalid API Key") as unknown as string,
    });
  });

  it("refuses a key that belongs to another advertiser than the connection's", async () => {
    const ctx = context(replayMntn(all), KEY, "99999");
    expect(await connector.check(ctx)).toEqual({
      ok: false,
      reason: "This MNTN key belongs to advertiser 12345, not 99999",
    });
    await expect(read(ctx, "2026-12-01", "2026-12-06")).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("refuses a key that reaches several advertisers, or none", async () => {
    const answer = (rows: object[]) => async () =>
      Response.json({ columns: [], rows }, { status: 200 });
    await expect(
      connector.listAccounts?.(
        context(
          answer([
            { ID: 1, Name: "One" },
            { ID: 2, Name: "Two" },
          ]),
        ),
      ),
    ).rejects.toThrow(/several advertisers/);
    await expect(connector.listAccounts?.(context(answer([])))).rejects.toBeInstanceOf(
      PermanentError,
    );
  });
});

describe("zones and currencies", () => {
  it("keeps an IANA zone and reads US abbreviations and Windows names as theirs", () => {
    expect(ianaZone("America/Chicago")).toBe("America/Chicago");
    expect(ianaZone("EST")).toBe("America/New_York");
    expect(ianaZone("Mountain Standard Time")).toBe("America/Denver");
    expect(ianaZone("Pacific Time")).toBe("America/Los_Angeles");
    expect(ianaZone("UTC")).toBe("UTC");
    expect(ianaZone(`Eastern${" ".repeat(50_000)}Time`)).toBe("America/New_York");
  });

  it("gives no zone for one it can't read, so the connection reports in UTC", () => {
    expect(ianaZone("-05:00")).toBeNull();
    expect(ianaZone("Mars/Olympus")).toBeNull();
    expect(ianaZone("")).toBeNull();
    expect(ianaZone(null)).toBeNull();
  });

  it("takes MNTN's currency code, US dollars when it names none, and refuses one that isn't a code", () => {
    expect(currencyOf("cad")).toBe("CAD");
    expect(currencyOf("")).toBe("USD");
    expect(currencyOf(undefined)).toBe("USD");
    expect(() => currencyOf("$")).toThrow(PermanentError);
  });
});

describe("daily campaign rows", () => {
  it("reads each campaign's day, with clicks where the advertiser is offered them", async () => {
    const rows = await read(context(), "2026-12-05", "2026-12-06");
    expect(rows.map((r) => [r.date, r.campaignId, r.campaignName])).toEqual([
      ["2026-12-05", "501", "Demo CTV"],
      ["2026-12-05", "502", "Demo Retargeting"],
      ["2026-12-06", "501", "Demo CTV"],
      ["2026-12-06", "502", "Demo Retargeting"],
    ]);
    expect(rows[2]).toEqual({
      date: "2026-12-06",
      campaignId: "501",
      campaignName: "Demo CTV",
      impressions: 22850,
      // MNTN's own 0: reported, so stored as 0.
      clicks: 0,
      spend: "719.77",
      currency: "USD",
      conversions: "0",
      conversionsValue: "0",
      viewThroughConversions: 0,
      videoP25: 22393,
      videoP50: 21936,
      videoP75: 21479,
      videoP100: 21022,
      visits: 45,
      lastTouchConversions: "0",
      lastTouchConversionsValue: "0",
      lastTouchViewConversions: 0,
      lastTouchVisits: 16,
    });
    expect(rows[3]?.clicks).toBe(5);
  });

  it("asks for clicks only when the advertiser's list offers them, and stores none as null", async () => {
    const { seen, http } = watching(replayMntn(all));
    const rows = await read(context(http, CTV_KEY), "2026-12-05", "2026-12-06");
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.clicks === null)).toBe(true);
    // Everything else is there as for any advertiser.
    expect(rows[0]).toMatchObject({ impressions: 22700, spend: "715.05", videoP100: 20884 });
    const asked = await Promise.all(
      seen
        .filter((r) => r.method === "POST")
        .map(async (r) => (await r.json()) as { data: string[] }),
    );
    const report = asked.find((q) => q.data.includes("graph.day"));
    expect(report?.data).not.toContain("graph.clicks");
    expect(report?.data).toContain("graph.vast100completion");
  });

  it("reads the column list once a run, with the key as /apilist's only query", async () => {
    const { seen, http } = watching(replayMntn(all));
    const ctx = context(http);
    await read(ctx, "2026-11-20", "2026-11-30");
    await read(ctx, "2026-12-01", "2026-12-06");
    const lists = seen.filter((r) => new URL(r.url).pathname === "/apilist");
    expect(lists).toHaveLength(1);
    expect(new URL(lists[0]?.url ?? "").searchParams.get("format")).toBe("json");
    expect(JSON.stringify(ctx.logs)).not.toContain(KEY);
  });

  it("pages through a window with limit and offset, sorted so pages don't shift", async () => {
    const { seen, http } = watching(replayMntn(all));
    const ctx = context(http);
    const offered = await listColumns(ctx);
    const paged = await readDays(ctx, { from: "2026-12-01", to: "2026-12-06" }, offered, 5);
    const whole = await readDays(ctx, { from: "2026-12-01", to: "2026-12-06" }, offered);
    expect(paged).toEqual(whole);
    expect(paged).toHaveLength(12);
    const pages = await Promise.all(
      seen
        .filter((r) => r.method === "POST")
        .slice(0, 3)
        .map(async (r) => (await r.json()) as Record<string, unknown>),
    );
    expect(pages.map((p) => [p.limit, p.offset])).toEqual([
      [5, 0],
      [5, 5],
      [5, 10],
    ]);
    expect(pages[0]?.sort).toEqual(["graph.day asc", "campaigninfo.id asc"]);
  });

  it("reads a window in spans of a month, and nothing before API 3.0's history", async () => {
    expect(spans({ from: "2026-10-01", to: "2026-11-15" })).toEqual([
      { from: "2026-10-01", to: "2026-10-31" },
      { from: "2026-11-01", to: "2026-11-15" },
    ]);
    const { seen, http } = watching(replayMntn(all));
    const ctx = context(http);
    const offered = await listColumns(ctx);
    expect(await readDays(ctx, { from: "2022-11-01", to: "2022-12-31" }, offered)).toEqual([]);
    expect(seen.filter((r) => r.method === "POST")).toHaveLength(0);
    await readDays(ctx, { from: "2022-12-20", to: "2023-01-05" }, offered);
    const [first] = await Promise.all(
      seen
        .filter((r) => r.method === "POST")
        .map(async (r) => (await r.json()) as { begin: string }),
    );
    expect(first?.begin).toBe(HISTORY_START);
  });

  it("fails a sync whose advertiser isn't offered a column every read needs", async () => {
    const replay = replayMntn(all);
    const http = async (req: Request) =>
      new URL(req.url).pathname === "/apilist"
        ? Response.json({ tables: [{ name: "Graph", columns: [{ name: "Day", table: "Graph" }] }] })
        : replay(req);
    await expect(read(context(http), "2026-12-01", "2026-12-06")).rejects.toThrow(
      /doesn't offer this advertiser campaigninfo.id/,
    );
  });

  it("fails rather than store a row on a day outside the one asked for", async () => {
    const replay = replayMntn(all);
    const http = async (req: Request) => {
      if (req.method !== "POST") return replay(req);
      const body = (await req.clone().json()) as { data: string[] };
      if (!body.data.includes("graph.day")) return replay(req);
      return Response.json({ columns: [], rows: [{ Day: "2026-11-01", ID: 501, Name: "x" }] });
    };
    await expect(read(context(http), "2026-12-01", "2026-12-06")).rejects.toBeInstanceOf(
      PermanentError,
    );
  });

  it("fails an answer that holds no list of rows", async () => {
    const replay = replayMntn(all);
    const http = async (req: Request) => {
      if (req.method !== "POST") return replay(req);
      const body = (await req.clone().json()) as { data: string[] };
      return body.data.includes("graph.day") ? Response.json({ error: "nope" }) : replay(req);
    };
    await expect(read(context(http), "2026-12-01", "2026-12-06")).rejects.toThrow(/unknown shape/);
  });
});

describe("reading cells", () => {
  const asked = new Set(["graph.day", "campaigninfo.id", "graph.spend", "graph.clicks"]);

  it("finds a cell by its metadata alias, its qualified name or its bare name, in any case", () => {
    const byAlias = cellReader([{ table: "graph", name: "spend", alias: "Cost" }]);
    expect(byAlias({ Cost: 3 }, "graph.spend")).toBe(3);
    const cell = cellReader([]);
    expect(cell({ "Graph.Spend": 1 }, "graph.spend")).toBe(1);
    expect(cell({ spend: 2 }, "graph.spend")).toBe(2);
    expect(cell({ SPEND: 4 }, "graph.spend")).toBe(4);
    expect(cell({}, "graph.spend")).toBeUndefined();
  });

  it("reads amounts exactly, counts whole, and an empty cell as no value", () => {
    expect(amount(12.5, "x")).toBe("12.5");
    expect(amount("0.10", "x")).toBe("0.10");
    expect(amount(1e-7, "x")).toBe("0.0000001");
    expect(amount(null, "x")).toBeNull();
    expect(() => amount("-1", "x")).toThrow();
    expect(wholeCount("12", "x")).toBe(12);
    expect(wholeCount("12.0", "x")).toBe(12);
    expect(wholeCount("", "x")).toBeNull();
    expect(() => wholeCount(1.5, "x")).toThrow();
  });

  it("reads a day with a time, a numeric campaign ID, and leaves columns not asked for null", () => {
    const row = readRow(
      { "Graph.Day": "2026-12-01T00:00:00", "CampaignInfo.ID": 77, Spend: "1.5", Clicks: null },
      cellReader([]),
      asked,
    );
    expect(row).toMatchObject({
      date: "2026-12-01",
      campaignId: "77",
      campaignName: "",
      impressions: 0,
      spend: "1.5",
    });
    expect(row.values.clicks).toBeNull();
    expect(row.values.conversions).toBeNull();
    expect(() => readRow({ Day: "2026-12-01" }, cellReader([]), asked)).toThrow(/no campaign/);
  });

  it("sums a campaign-day MNTN splits, keeping a measure no part has null", () => {
    const cell = cellReader([]);
    const parts = [
      { Day: "2026-12-01", ID: "5", Name: "Demo CTV", Impressions: 10, Spend: 0.1, Clicks: 1 },
      { Day: "2026-12-01", ID: "5", Name: "", Impressions: 5, Spend: "0.2", Clicks: null },
    ].map((r) => readRow(r, cell, new Set([...asked, "graph.impressions", "campaigninfo.name"])));
    expect(toCampaignRows(parts, "USD")).toEqual([
      expect.objectContaining({
        campaignName: "Demo CTV",
        impressions: 15,
        spend: "0.3",
        clicks: 1,
        conversions: null,
      }),
    ]);
  });
});

describe("errors", () => {
  it("sorts MNTN's answers into the SDK's errors, never repeating the key", () => {
    const body = JSON.stringify({ title: "Bad Request", errorCode: "METADATA_ERROR" });
    expect(mntnError(400, body, null, KEY)).toBeInstanceOf(PermanentError);
    expect(mntnError(400, body, null, KEY).message).toBe("MNTN 400: Bad Request (METADATA_ERROR)");
    expect(mntnError(413, "", null, KEY)).toBeInstanceOf(PermanentError);
    expect(mntnError(403, "", null, KEY)).toBeInstanceOf(AccessDeniedError);
    expect(mntnError(500, "", null, KEY)).toBeInstanceOf(TransientError);
    expect(mntnError(504, "", null, KEY)).toBeInstanceOf(TransientError);
    const limited = mntnError(429, "", "30", KEY);
    expect(limited).toBeInstanceOf(RateLimitedError);
    expect((limited as RateLimitedError).retryAfterSeconds).toBe(30);
    const echoed = mntnError(400, JSON.stringify({ title: `key ${KEY} bad` }), null, KEY);
    expect(echoed.message).not.toContain(KEY);
  });

  it("retries a request that never reached MNTN, without the key in the message", async () => {
    const http = async () => {
      throw new Error(`connect failed for https://api3.mountain.com/apilist?key=${KEY}`);
    };
    const error = await listColumns(context(http)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransientError);
    expect((error as Error).message).not.toContain(KEY);
  });
});
