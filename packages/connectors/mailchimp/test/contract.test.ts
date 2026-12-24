import {
  AccessDeniedError,
  discoverAccounts,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  runSync,
  TransientError,
} from "@backcast/connectors-sdk";
import {
  describeConnectorContract,
  MemoryDestination,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import {
  amountOf,
  apiBase,
  classifyMailchimpError,
  connector,
  dataCenter,
  mailchimpCredentials,
  readCampaigns,
} from "../src/index.ts";
import fixtures from "./fixtures/recordings.json" with { type: "json" };
import { DC, replayMailchimp, type MailchimpFixtures, type Seen } from "./replay.ts";

const recordings = fixtures as unknown as MailchimpFixtures;
const ACCOUNT = "0a0a0a0a0a0a0a0a0a0a0a0a0";

// Joined at run time: written out whole, a made-up key still looks like a real one to secret
// scanning.
const KEY = ["0".repeat(32), DC].join("-");

const context = (
  options: {
    data?: MailchimpFixtures;
    seen?: Seen[];
    maxPage?: number;
    failures?: Parameters<typeof replayMailchimp>[4];
    accountId?: string;
  } = {},
) =>
  testContext({
    config: { accountId: options.accountId ?? ACCOUNT, currency: "CAD" },
    credentials: { apiKey: KEY },
    http: replayMailchimp(
      options.data ?? recordings,
      KEY,
      options.seen,
      options.maxPage,
      options.failures,
    ),
    // The brand's reporting zone, taken when connecting: never the account's own.
    accountTimeZone: "America/New_York",
  });

describeConnectorContract(connector, { today: "2026-12-07", context: () => context() });

const sync = async (ctx = context(), mode: "incremental" | "backfill" = "incremental") => {
  const dest = new MemoryDestination();
  const result = await runSync(connector, "campaigns", ctx, dest, {
    today: "2026-12-07",
    mode,
    state: null,
    now: () => "2026-12-07T12:00:00.000Z",
    sleep: async () => {},
  });
  return {
    result,
    rows: dest.rows(ctx.connectionId, "campaigns") as unknown as Record<string, unknown>[],
  };
};

describe("mailchimp campaigns", () => {
  it("lands each sent campaign on the brand day it was sent, with its lifetime counts", async () => {
    const { result, rows } = await sync();
    expect(result.error).toBeUndefined();
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          date: "2026-12-01",
          campaignId: "c000000001",
          campaignName: "Demo December newsletter",
          recipients: 1000,
          // Sent less hard and soft bounces and syntax errors.
          delivered: 990,
          bounced: 10,
          // Totals, not unique opens and clicks.
          opens: 420,
          clicks: 55,
          unsubscribes: 3,
          conversions: 7,
          // total_spent, the orders' totals with nothing taken off.
          conversionValue: "512.4",
          currency: "USD",
        },
        // 03:30 UTC on December 3 is December 2 in New York.
        expect.objectContaining({
          date: "2026-12-02",
          campaignId: "c000000002",
          delivered: 497,
          bounced: 3,
          conversionValue: "89.991",
        }),
        // A report with no bounces or ecommerce yet: none, and no orders, from a connected store.
        expect.objectContaining({
          date: "2026-12-06",
          campaignId: "c000000007",
          bounced: 0,
          delivered: 250,
          conversions: 0,
          conversionValue: "0",
          currency: "USD",
        }),
      ]),
    );
    for (const row of rows) {
      expect(mappings.mailchimpCampaignDaily.safeParse(row).success).toBe(true);
    }
    // No RSS or automation report, no canceled send, nothing before the 60-day window.
    expect(rows.map((r) => r.campaignId).sort()).toEqual([
      "c000000001",
      "c000000002",
      "c000000007",
    ]);
  });

  it("reads a year on backfill, so older campaigns load", async () => {
    const { result, rows } = await sync(context(), "backfill");
    expect(result.error).toBeUndefined();
    expect(rows.map((r) => r.campaignId)).toContain("c000000006");
    expect(rows.map((r) => r.campaignId)).not.toContain("c000000004");
  });

  it("leaves orders unknown, in the brand's currency, for an account with no connected store", async () => {
    const rows = await readCampaigns(context({ data: { ...recordings, stores: [] } }), {
      from: "2026-12-01",
      to: "2026-12-06",
    });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({ conversions: null, conversionValue: null, currency: "CAD" });
      expect(mappings.mailchimpCampaignDaily.safeParse(row).success).toBe(true);
    }
  });

  it("pages reports and stores by offset, filtering by send time a day wider each side", async () => {
    const seen: Seen[] = [];
    const rows = await readCampaigns(context({ seen, maxPage: 1 }), {
      from: "2026-12-01",
      to: "2026-12-06",
    });
    expect(rows).toHaveLength(3);
    const reports = seen.filter((s) => s.path === "/3.0/reports");
    expect(reports[0]?.params).toMatchObject({
      since_send_time: "2026-11-30T00:00:00+00:00",
      before_send_time: "2026-12-08T00:00:00+00:00",
      count: "1000",
      offset: "0",
    });
    expect(reports.length).toBeGreaterThan(1);
    expect(reports.map((s) => s.params.offset)).toContain("1");
    expect(seen.filter((s) => s.path === "/3.0/ecommerce/stores").length).toBeGreaterThan(0);
    // Only report fields Backcast uses are asked for: nothing about recipients.
    expect(reports[0]?.params.fields).not.toMatch(/email-activity|sent-to|list_name/);
  });

  it("fails rather than load part when Mailchimp gives fewer reports than it counts", async () => {
    const short = replayMailchimp(recordings, KEY);
    const ctx = {
      ...context(),
      http: async (req: Request) => {
        const res = await short(req);
        if (!new URL(req.url).pathname.endsWith("/reports")) return res;
        const body = (await res.json()) as { reports: unknown[]; total_items: number };
        return Response.json({ ...body, total_items: body.total_items + 5 });
      },
    };
    await expect(readCampaigns(ctx, { from: "2026-12-01", to: "2026-12-06" })).rejects.toThrow(
      TransientError,
    );
  });

  it("refuses a key that now reaches another account", async () => {
    const { result } = await sync(context({ accountId: "0b0b0b0b0b0b0b0b0b0b0b0b0" }));
    expect(result.error).toBeInstanceOf(PermanentError);
    expect(String(result.error)).toMatch(/reaches account 0a0a/);
  });

  it("keeps no recipient's or account owner's details", async () => {
    const { rows } = await sync(context(), "backfill");
    const text = JSON.stringify(rows);
    for (const leak of [
      "owner@example.com",
      "Demo Owner",
      "demo-owner",
      "subject",
      "Demo audience",
    ]) {
      expect(text).not.toContain(leak);
    }
  });

  it("maps a 401 to a new login, a 429 to waiting, and a 5xx to a retry", async () => {
    for (const [status, error] of [
      [401, ReauthRequiredError],
      [403, AccessDeniedError],
      [429, RateLimitedError],
      [503, TransientError],
      [400, PermanentError],
    ] as const) {
      const { result } = await sync(context({ failures: { "/3.0/reports": { status } } }));
      expect(result.error).toBeInstanceOf(error);
    }
  });
});

describe("mailchimp logins", () => {
  it("lists the one account a key reaches, with no zone or currency of its own", async () => {
    const found = await discoverAccounts(connector, context());
    expect(found.accounts).toEqual([
      { id: ACCOUNT, name: "Example Outfitters", timeZone: null, currency: null },
    ]);
  });

  it("calls the data center the key names", () => {
    expect(dataCenter(KEY)).toBe("us21");
    expect(apiBase(KEY)).toBe("https://us21.api.mailchimp.com/3.0");
  });

  it("takes only a key with a data center, never a host", () => {
    expect(mailchimpCredentials.safeParse({ apiKey: KEY }).success).toBe(true);
    for (const apiKey of [
      "0".repeat(32),
      `${"0".repeat(32)}-us21.example.com`,
      `${"0".repeat(32)}-evil/`,
      `${"g".repeat(32)}-us21`,
    ]) {
      expect(mailchimpCredentials.safeParse({ apiKey }).success).toBe(false);
    }
  });

  it("reads Mailchimp's error detail without the key", () => {
    const error = classifyMailchimpError(
      401,
      JSON.stringify({
        title: "API Key Invalid",
        status: 401,
        detail: "Your API key may be invalid.",
      }),
      "Mailchimp account",
    );
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect(error.message).toBe("Mailchimp account returned 401: Your API key may be invalid.");
    expect(classifyMailchimpError(429, "", "x", "30")).toMatchObject({ retryAfterSeconds: 30 });
  });

  it("keeps amounts exact to six places, and refuses a negative one", () => {
    expect(amountOf(512.4, "c")).toBe("512.4");
    expect(amountOf(0, "c")).toBe("0");
    expect(amountOf(1234567.891234, "c")).toBe("1234567.891234");
    expect(() => amountOf(-1, "c")).toThrow(PermanentError);
  });
});
