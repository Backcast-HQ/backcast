import {
  AccessDeniedError,
  dayIn,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, describe, expect, it } from "vitest";
import {
  channelOf,
  CLOCK,
  connector,
  CONVERSION_METRIC_ID,
  mapReport,
  numberToDecimal,
  omnisendError,
  readAutomations,
  readCampaigns,
  requestBodies,
  spans,
} from "../src/index.ts";
import recorded from "./fixtures/recordings.json";
import { type OmnisendFixtures, type OmnisendSend, replayOmnisend, type Seen } from "./replay.ts";

const fixtures = recorded as unknown as OmnisendFixtures;
const BRAND = "000000000000000000000b01";
const ZONE = "America/Denver";
const NOW = new Date("2026-12-20T18:00:00Z");
const WELCOME = "00000000000000000000a001";

beforeAll(() => {
  CLOCK.now = () => NOW;
});

function ctx(
  opts: {
    fixtures?: OmnisendFixtures;
    seen?: Seen[];
    maxPage?: number;
    brandId?: string;
    key?: string;
    failures?: Parameters<typeof replayOmnisend>[3];
  } = {},
) {
  return testContext({
    config: { brandId: opts.brandId ?? BRAND },
    credentials: { apiKey: opts.key ?? fixtures.key },
    http: replayOmnisend(opts.fixtures ?? fixtures, opts.seen ?? [], opts.maxPage, opts.failures),
    accountTimeZone: ZONE,
  });
}

/** What the fixtures sent in a window, by brand day, straight from the recorded sends. */
function expected(type: OmnisendSend["type"], from: string, to: string) {
  const sums = new Map<string, { sent: number; failed: number; opened: number; orders: number }>();
  for (const s of fixtures.sends) {
    if (s.type !== type) continue;
    const day = dayIn(s.at, ZONE);
    if (day < from || day > to) continue;
    const key = `${day} ${s.activityId} ${channelOf(s.channel)}`;
    const into = sums.get(key) ?? { sent: 0, failed: 0, opened: 0, orders: 0 };
    into.sent += s.sent;
    into.failed += s.failed;
    into.opened += s.opened;
    into.orders += s.attributedOrders;
    sums.set(key, into);
  }
  return sums;
}

describe("spans", () => {
  it("writes each range at the offset its days start with, and splits where it changes", () => {
    expect(spans({ from: "2026-10-25", to: "2026-11-05" }, ZONE, NOW)).toEqual([
      {
        firstDay: "2026-10-25",
        lastDay: "2026-11-01",
        from: "2026-10-25T00:00:00-06:00",
        // The 25-hour day runs to the next midnight in standard time: 01:00 in daylight time.
        to: "2026-11-02T01:00:00-06:00",
      },
      {
        firstDay: "2026-11-02",
        lastDay: "2026-11-05",
        from: "2026-11-02T00:00:00-07:00",
        to: "2026-11-06T00:00:00-07:00",
      },
    ]);
  });

  it("ends a 23-hour day at 23:00 in the offset it started in", () => {
    const [first] = spans({ from: "2026-03-01", to: "2026-03-10" }, ZONE, NOW);
    expect(first).toMatchObject({ lastDay: "2026-03-08", to: "2026-03-08T23:00:00-07:00" });
  });

  it("keeps each range to 30 days, stops at now, and asks nothing of the future", () => {
    const ranges = spans({ from: "2026-11-02", to: "2026-12-31" }, ZONE, NOW);
    expect(ranges.map((r) => [r.firstDay, r.lastDay])).toEqual([
      ["2026-11-02", "2026-12-01"],
      ["2026-12-02", "2026-12-20"],
    ]);
    expect(ranges[1]?.to).toBe("2026-12-20T11:00:00-07:00");
    expect(spans({ from: "2026-12-21", to: "2026-12-31" }, ZONE, NOW)).toEqual([]);
  });

  it("handles a zone without daylight time, and one with a half-hour offset", () => {
    expect(spans({ from: "2026-06-01", to: "2026-06-02" }, "UTC", NOW)[0]).toMatchObject({
      from: "2026-06-01T00:00:00+00:00",
      to: "2026-06-03T00:00:00+00:00",
    });
    expect(spans({ from: "2026-06-01", to: "2026-06-01" }, "Asia/Kolkata", NOW)[0]).toMatchObject({
      from: "2026-06-01T00:00:00+05:30",
      to: "2026-06-02T00:00:00+05:30",
    });
  });
});

describe("requestBodies", () => {
  it("asks totals per activity and channel by day, four ranges a request, narrowed to the type", () => {
    const ranges = spans({ from: "2026-01-01", to: "2026-06-30" }, ZONE, NOW);
    const bodies = requestBodies(ranges, "Automation") as { queries: Record<string, unknown>[] }[];
    expect(bodies).toHaveLength(Math.ceil(ranges.length / 4));
    expect(bodies[0]?.queries).toHaveLength(4);
    expect(bodies[0]?.queries[0]).toMatchObject({
      alias: "automation-2026-01-01",
      dimensions: [
        { name: "timestamp", granularity: "day" },
        { name: "marketingActivityID" },
        { name: "messageChannel" },
      ],
      dateRange: { interval: "custom", from: "2026-01-01T00:00:00-07:00" },
      filters: [{ name: "marketingActivityType", operator: "in", values: ["Automation"] }],
    });
    const metrics = (bodies[0]?.queries[0]?.metrics as { name: string }[]).map((m) => m.name);
    // Totals that sum across days; Omnisend's rates never.
    expect(metrics).not.toContain("openRate");
    expect(metrics).not.toContain("openedUnique");
  });
});

describe("mapReport", () => {
  const range = {
    firstDay: "2026-11-01",
    lastDay: "2026-11-01",
    from: "2026-11-01T00:00:00-06:00",
    to: "2026-11-02T01:00:00-06:00",
  };
  const row = (extra: Record<string, unknown>) => ({
    timestamp: "2026-11-01",
    marketingActivityID: "c1",
    messageChannel: "Email",
    sent: 100,
    failed: 4,
    opened: 50,
    clicked: 10,
    unsubscribedUnique: 1,
    attributedOrders: 2,
    attributedRevenue: 0.1,
    ...extra,
  });

  it("derives delivered from sent less failed, and folds the 25th hour into its day", () => {
    const out = mapReport(
      {
        reports: [
          {
            alias: "campaign-2026-11-01",
            rows: [
              row({}),
              row({ timestamp: "2026-11-02", sent: 10, failed: 0, attributedRevenue: 0.2 }),
            ],
          },
        ],
      },
      [range],
      "Campaign",
    );
    expect(out).toEqual([
      {
        date: "2026-11-01",
        activityId: "c1",
        sendChannel: "email",
        recipients: 110,
        delivered: 106,
        bounced: 4,
        opens: 100,
        clicks: 20,
        unsubscribes: 2,
        conversions: 4,
        // Exact: never 0.30000000000000004.
        conversionValue: "0.3",
      },
    ]);
  });

  it("leaves out a row of nothing, and refuses rows it can't place", () => {
    const zero = row({
      sent: 0,
      failed: 0,
      opened: 0,
      clicked: 0,
      unsubscribedUnique: 0,
      attributedOrders: 0,
      attributedRevenue: 0,
    });
    const map = (r: Record<string, unknown>, alias = "campaign-2026-11-01") =>
      mapReport({ reports: [{ alias, rows: [r] }] }, [range], "Campaign");
    expect(map(zero)).toEqual([]);
    expect(() => map(row({ marketingActivityID: "undefined" }))).toThrow(PermanentError);
    expect(() => map(row({ timestamp: "2026-10-31" }))).toThrow(PermanentError);
    expect(() => map(row({ sent: 1.5 }))).toThrow(/not a whole count/);
    expect(() => map(row({ attributedRevenue: -1 }))).toThrow(/negative/);
    expect(() => map(row({ messageChannel: "WhatsApp" }))).toThrow(PermanentError);
    expect(() => map(row({}), "campaign-2026-12-01")).toThrow(PermanentError);
  });

  it("names channels as the warehouse does", () => {
    expect(["Email", "SMS", "Push"].map(channelOf)).toEqual(["email", "sms", "mobile_push"]);
  });

  it("reads numbers as the exact decimals they print as", () => {
    expect(numberToDecimal(1234.5)).toBe("1234.5");
    expect(numberToDecimal(1e-7)).toBe("0.0000001");
    expect(numberToDecimal(100)).toBe("100");
    expect(numberToDecimal(0)).toBe("0");
    expect(numberToDecimal(2e21)).toBe("2000000000000000000000");
    expect(numberToDecimal(-0.5)).toBe("-0.5");
    expect(numberToDecimal(0)).toBe("0");
  });
});

describe("reads", () => {
  it("lands each campaign's sends on the brand day they went out, exactly as sent", async () => {
    const window = { from: "2026-09-01", to: "2026-12-20" };
    const rows = await readCampaigns(ctx(), window);
    const want = expected("Campaign", window.from, window.to);
    expect(rows.length).toBe(want.size);
    for (const r of rows) {
      const w = want.get(`${r.date} ${r.campaignId} ${r.sendChannel}`);
      expect(w).toBeDefined();
      expect(r.recipients).toBe(w?.sent);
      expect(r.bounced).toBe(w?.failed);
      expect(r.delivered).toBe((w?.sent ?? 0) - (w?.failed ?? 0));
      expect(r.opens).toBe(w?.opened);
      expect(r.conversions).toBe(w?.orders);
      expect(r).toMatchObject({ conversionMetricId: CONVERSION_METRIC_ID, currency: "USD" });
    }
    expect(new Set(rows.map((r) => r.sendChannel))).toEqual(
      new Set(["email", "sms", "mobile_push"]),
    );
    // Texts have no opens.
    expect(rows.filter((r) => r.sendChannel === "sms").every((r) => r.opens === 0)).toBe(true);
  });

  it("counts automation sends on the brand's days across both changes of offset", async () => {
    for (const window of [
      { from: "2026-02-20", to: "2026-03-20" },
      { from: "2026-10-15", to: "2026-11-15" },
    ]) {
      const rows = await readAutomations(ctx(), window);
      const want = expected("Automation", window.from, window.to);
      expect(rows.length).toBe(want.size);
      for (const r of rows) {
        expect(r.recipients).toBe(want.get(`${r.date} ${r.automationId} ${r.sendChannel}`)?.sent);
      }
    }
    // 23:30 on the 25-hour day, and on the 23-hour day, stay on their own day.
    const fall = await readAutomations(ctx(), { from: "2026-11-01", to: "2026-11-02" });
    const spring = await readAutomations(ctx(), { from: "2026-03-08", to: "2026-03-09" });
    const welcome = (
      rows: { date: string; automationId: string; recipients: number }[],
      d: string,
    ) =>
      rows
        .filter((r) => r.automationId === WELCOME && r.date === d)
        .reduce((n, r) => n + r.recipients, 0);
    expect(welcome(fall, "2026-11-01")).toBe(
      expected("Automation", "2026-11-01", "2026-11-01").get(`2026-11-01 ${WELCOME} email`)?.sent,
    );
    expect(welcome(spring, "2026-03-08")).toBe(
      expected("Automation", "2026-03-08", "2026-03-08").get(`2026-03-08 ${WELCOME} email`)?.sent,
    );
  });

  it("names each campaign and automation, and keeps a deleted campaign's sends unnamed", async () => {
    const rows = await readCampaigns(ctx(), { from: "2025-11-20", to: "2026-12-20" });
    const listed = new Set(fixtures.campaigns.map((c) => c.id));
    const unnamed = rows.filter((r) => !listed.has(r.campaignId));
    expect(unnamed.length).toBeGreaterThan(0);
    expect(unnamed.every((r) => r.campaignName === "")).toBe(true);
    expect(rows.filter((r) => listed.has(r.campaignId)).every((r) => r.campaignName !== "")).toBe(
      true,
    );
    const flows = await readAutomations(ctx(), { from: "2026-12-01", to: "2026-12-20" });
    expect(new Set(flows.map((r) => r.automationName))).toEqual(
      new Set(["Example welcome series", "Example abandoned cart", "Example browse reminder"]),
    );
  });

  it("spends one reports request on a 60-day window, and stops listing once every name is found", async () => {
    const seen: Seen[] = [];
    await readCampaigns(ctx({ seen, maxPage: 5 }), { from: "2026-10-22", to: "2026-12-20" });
    expect(seen.filter((s) => s.path === "/api/analytics/reports")).toHaveLength(1);
    const pages = seen.filter((s) => s.path === "/api/campaigns").length;
    // The newest campaigns come first: a recent window needs only a few of the pages.
    expect(pages).toBeGreaterThan(1);
    expect(pages).toBeLessThan(Math.ceil(fixtures.campaigns.length / 5));
  });

  it("asks no names when nothing was sent", async () => {
    const seen: Seen[] = [];
    const empty = { ...fixtures, sends: [] };
    expect(
      await readCampaigns(ctx({ fixtures: empty, seen }), { from: "2026-12-01", to: "2026-12-20" }),
    ).toEqual([]);
    expect(seen.some((s) => s.path === "/api/campaigns")).toBe(false);
  });
});

describe("the brand", () => {
  it("lists the key's one brand, taking the brand's zone and Omnisend's currency", async () => {
    const accounts = await connector.listAccounts?.(ctx());
    expect(accounts).toEqual([
      { id: BRAND, name: "Example Store", timeZone: null, currency: "USD" },
    ]);
  });

  it("refuses a key for another brand", async () => {
    await expect(connector.check(ctx({ brandId: "000000000000000000000b02" }))).rejects.toThrow(
      AccessDeniedError,
    );
  });

  it("fails a read for a brand with no currency", async () => {
    const noCurrency = { ...fixtures, brand: { ...fixtures.brand, currency: "" } };
    await expect(
      readCampaigns(ctx({ fixtures: noCurrency }), { from: "2026-12-01", to: "2026-12-20" }),
    ).rejects.toThrow(/no currency/);
  });
});

describe("errors", () => {
  it("sorts Omnisend's answers into the SDK's errors", () => {
    const now = new Date("2026-12-20T18:00:00Z");
    expect(omnisendError(401, "{}", null)).toBeInstanceOf(ReauthRequiredError);
    expect(omnisendError(403, '{"detail":"forbidden"}', null)).toBeInstanceOf(AccessDeniedError);
    expect(omnisendError(410, "{}", null)).toBeInstanceOf(PermanentError);
    expect(omnisendError(400, '{"title":"Bad Request"}', null)).toBeInstanceOf(PermanentError);
    const minute = omnisendError(429, "{}", "30", now);
    expect(minute).toBeInstanceOf(RateLimitedError);
    expect((minute as RateLimitedError).retryAfterSeconds).toBe(30);
    const day = omnisendError(429, '{"retryAfter":7200}', null, now);
    expect(day).toBeInstanceOf(QuotaExhaustedError);
    expect((day as QuotaExhaustedError).resetsAt).toBe("2026-12-20T20:00:00.000Z");
    expect(omnisendError(524, "", null).name).toBe("TransientError");
  });

  it("never carries Omnisend's whole text", () => {
    const long = JSON.stringify({ detail: "x".repeat(5000) });
    expect(omnisendError(400, long, null).message.length).toBeLessThan(260);
  });

  it("fails a read on a refused key or a refused report", async () => {
    const window = { from: "2026-12-01", to: "2026-12-20" };
    await expect(readCampaigns(ctx({ key: "wrong" }), window)).rejects.toThrow(ReauthRequiredError);
    await expect(
      readCampaigns(
        ctx({
          failures: { "/api/analytics/reports": { status: 403, body: { detail: "no scope" } } },
        }),
        window,
      ),
    ).rejects.toThrow(AccessDeniedError);
  });
});
