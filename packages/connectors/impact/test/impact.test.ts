import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  amountOf,
  authorization,
  BACKFILL_DAYS,
  connector,
  eventInstant,
  impactError,
  rangeParams,
  ranges,
  readActions,
  RESTATEMENT_DAYS,
} from "../src/index.ts";
import recorded from "./fixtures/recordings.json";
import { type ImpactFixtures, replayImpact, type Seen } from "./replay.ts";

const fixtures = recorded as unknown as ImpactFixtures;
const SID = fixtures.accountSid;

function ctx(
  opts: {
    fixtures?: ImpactFixtures;
    seen?: Seen[];
    maxPage?: number;
    sid?: string;
    token?: string;
    failures?: Parameters<typeof replayImpact>[3];
  } = {},
) {
  const f = opts.fixtures ?? fixtures;
  return testContext({
    config: { accountSid: opts.sid ?? SID },
    credentials: { accountSid: SID, authToken: opts.token ?? f.authToken },
    http: replayImpact(f, opts.seen ?? [], opts.maxPage, opts.failures),
    accountTimeZone: "America/Denver",
  });
}

/** The fixtures with these actions on the US program in place of the recorded ones. */
function withActions(actions: Record<string, unknown>[]): ImpactFixtures {
  return { ...fixtures, actions: { "10001": actions } };
}

const action = (over: Record<string, unknown> = {}) => ({
  Id: "1000.1.1",
  CampaignId: 10001,
  MediaPartnerId: 200001,
  MediaPartnerName: "Example Coupons",
  State: "PENDING",
  Currency: "USD",
  Amount: 100,
  Payout: 10,
  EventDate: "2026-11-15T12:00:00-08:00",
  CreationDate: "2026-11-15T12:03:00-08:00",
  Oid: "ORDER-SECRET-1",
  CustomerId: "someone@example.com",
  IpAddress: "192.0.2.10",
  PromoCode: "EXAMPLE10",
  CustomerCity: "Denver",
  ...over,
});

describe("ranges", () => {
  it("splits a window into ranges Impact accepts, oldest first", () => {
    expect(ranges({ from: "2026-09-22", to: "2026-12-20" })).toEqual([
      { from: "2026-09-22", to: "2026-11-04" },
      { from: "2026-11-05", to: "2026-12-18" },
      { from: "2026-12-19", to: "2026-12-20" },
    ]);
    expect(ranges({ from: "2026-12-20", to: "2026-12-20" })).toEqual([
      { from: "2026-12-20", to: "2026-12-20" },
    ]);
  });

  it("asks for a range's brand days with the brand zone's offsets, under 45 days across a change of offset", () => {
    const [first] = ranges({ from: "2026-10-01", to: "2026-12-20" });
    if (!first) throw new Error("no range");
    const params = rangeParams(first, "America/Denver");
    expect(params).toEqual({
      ActionDateStart: "2026-10-01T00:00:00-06:00",
      ActionDateEnd: "2026-11-13T23:59:59-07:00",
    });
    const span = Date.parse(params.ActionDateEnd ?? "") - Date.parse(params.ActionDateStart ?? "");
    expect(span).toBeLessThan(45 * 86_400_000);
  });

  it("re-reads 90 days, as no locking period can be read, and backfills just under three years", () => {
    expect(RESTATEMENT_DAYS).toBe(90);
    const [stream] = connector.streams;
    expect(stream?.restatementWindowDays).toBe(90);
    expect(stream?.backfillDays).toBe(BACKFILL_DAYS);
    expect(BACKFILL_DAYS).toBeLessThan(3 * 365);
  });
});

describe("reading actions", () => {
  it("reads every program in each range, one request a page", async () => {
    const seen: Seen[] = [];
    await readActions(ctx({ seen }), { from: "2026-09-22", to: "2026-12-20" });
    const actions = seen.filter((s) => s.path.endsWith("/Actions"));
    // Three programs, three ranges.
    expect(actions).toHaveLength(9);
    expect(new Set(actions.map((s) => s.params.CampaignId))).toEqual(
      new Set(["10001", "10002", "10003"]),
    );
    expect(seen.filter((s) => s.path.endsWith("/Campaigns"))).toHaveLength(1);
  });

  it("lands the same rows whether Impact pages by 7 or all at once", async () => {
    const window = { from: "2026-09-01", to: "2026-12-20" };
    const whole = await readActions(ctx(), window);
    const seen: Seen[] = [];
    const paged = await readActions(ctx({ seen, maxPage: 7 }), window);
    expect(paged).toEqual(whole);
    expect(seen.some((s) => s.params.Page === "2")).toBe(true);
  });

  it("counts an action on the brand's day of its event, not Impact's", async () => {
    const f = withActions([
      // 23:30 Pacific is 00:30 the next day in Mountain.
      action({ Id: "1", EventDate: "2026-11-15T23:30:00-08:00" }),
      action({ Id: "2", EventDate: "2026-11-15T22:30:00-08:00", Amount: "50.25", Payout: "5" }),
    ]);
    const rows = await readActions(ctx({ fixtures: f }), { from: "2026-11-01", to: "2026-11-30" });
    expect(rows).toEqual([
      expect.objectContaining({ date: "2026-11-16", actions: 1, saleAmount: "100" }),
      expect.objectContaining({ date: "2026-11-15", actions: 1, saleAmount: "50.25" }),
    ]);
  });

  it("splits by state and currency, sums exactly, and counts an action once", async () => {
    const f = withActions([
      action({ Id: "1", Amount: 0.1, Payout: 0.01 }),
      action({ Id: "2", Amount: "0.2", Payout: "0.02" }),
      action({ Id: "2", Amount: "0.2", Payout: "0.02" }),
      action({ Id: "3", State: "APPROVED", Amount: 40 }),
      action({ Id: "4", State: "REVERSED", Amount: 60, Payout: 6 }),
      action({ Id: "5", Currency: "cad", Amount: 70 }),
      // A lead with no sale amount.
      action({ Id: "6", Amount: null, Payout: 2 }),
    ]);
    const rows = await readActions(ctx({ fixtures: f }), { from: "2026-11-01", to: "2026-11-30" });
    const by = (state: string, currency = "USD") =>
      rows.find((r) => r.state === state && r.currency === currency);
    expect(by("pending")).toMatchObject({ actions: 3, saleAmount: "0.3", commission: "2.03" });
    expect(by("approved")).toMatchObject({ actions: 1, saleAmount: "40" });
    expect(by("reversed")).toMatchObject({ actions: 1, saleAmount: "60", commission: "6" });
    expect(by("pending", "CAD")).toMatchObject({ actions: 1, saleAmount: "70" });
  });

  it("names each partner by its latest action's name", async () => {
    const rows = await readActions(ctx(), { from: "2026-09-01", to: "2026-12-20" });
    const names = new Set(rows.filter((r) => r.partnerId === "200004").map((r) => r.partnerName));
    expect(names).toEqual(new Set(["Example Reviews"]));
  });

  it("keeps nothing about an order or a customer", async () => {
    const rows = await readActions(ctx(), { from: "2026-09-01", to: "2026-12-20" });
    const text = JSON.stringify(rows);
    for (const leak of [
      "ORDER-",
      "@example.com",
      "192.0.2.",
      "EXAMPLE",
      "Denver",
      "Made-up note",
    ]) {
      expect(text).not.toContain(leak);
    }
    const one = await readActions(ctx({ fixtures: withActions([action()]) }), {
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(Object.keys(one[0] ?? {}).sort()).toEqual([
      "actions",
      "commission",
      "currency",
      "date",
      "partnerId",
      "partnerName",
      "saleAmount",
      "state",
    ]);
  });

  it("fails on an action it can't place or count, never guessing", async () => {
    const window = { from: "2026-11-01", to: "2026-11-30" };
    for (const [over, message] of [
      [{ EventDate: "2026-11-15T12:00:00" }, "without a time zone offset"],
      [{ State: "DISPUTED" }, "a state Backcast doesn't know"],
      [{ MediaPartnerId: null }, "without a partner"],
      [{ Currency: "" }, "without a currency"],
      [{ Amount: "twelve" }, "isn't a number"],
    ] as const) {
      await expect(
        readActions(ctx({ fixtures: withActions([action(over)]) }), window),
        message,
      ).rejects.toThrow(message);
    }
  });
});

describe("amounts and times", () => {
  it("reads amounts as exact decimals, never through a float sum", () => {
    expect(amountOf(12.5, "x")).toBe("12.5");
    expect(amountOf("12.50", "x")).toBe("12.50");
    expect(amountOf("-3.25", "x")).toBe("-3.25");
    expect(amountOf("1.23456789", "x")).toBe("1.234567");
    expect(amountOf(null, "x")).toBe("0");
    expect(amountOf(1e-9, "x")).toBe("0");
    expect(() => amountOf("1,000", "x")).toThrow(PermanentError);
  });

  it("reads an event date with its offset as an instant", () => {
    expect(eventInstant("2026-11-15T23:30:00-08:00")).toBe("2026-11-16T07:30:00.000Z");
    expect(eventInstant("2026-11-15T23:30:00Z")).toBe("2026-11-15T23:30:00.000Z");
  });
});

describe("auth and errors", () => {
  it("sends the SID and token as HTTP Basic", () => {
    expect(authorization({ accountSid: " IRabc123 ", authToken: "tok " })).toBe(
      `Basic ${Buffer.from("IRabc123:tok").toString("base64")}`,
    );
  });

  it("sorts Impact's errors, with only a short reason", () => {
    expect(impactError(401, "{}", null)).toBeInstanceOf(ReauthRequiredError);
    expect(impactError(403, "{}", null)).toBeInstanceOf(AccessDeniedError);
    const limited = impactError(429, '{"Message":"Too many requests"}', "120");
    expect(limited).toBeInstanceOf(RateLimitedError);
    expect((limited as RateLimitedError).retryAfterSeconds).toBe(120);
    expect(impactError(400, "x".repeat(5000), null).message.length).toBeLessThan(300);
  });

  it("asks for new credentials when Impact refuses the token", async () => {
    await expect(
      readActions(ctx({ token: "wrong" }), { from: "2026-12-01", to: "2026-12-20" }),
    ).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it("refuses credentials for another account than the connection's", async () => {
    expect(await connector.check(ctx({ sid: "IR0000000000000000000000000000999" }))).toEqual({
      ok: false,
      reason: "these Impact credentials are for another account than the connection's",
    });
    expect(await connector.check(ctx())).toEqual({ ok: true });
  });

  it("lists the one account a SID reaches, named by its programs, in the brand's zone", async () => {
    const accounts = await connector.listAccounts?.(ctx());
    expect(accounts).toEqual([
      {
        id: SID,
        name: "Example Store US and 2 more programs",
        timeZone: null,
        currency: null,
      },
    ]);
  });

  it("never logs the token", async () => {
    const c = ctx();
    await readActions(c, { from: "2026-12-01", to: "2026-12-20" });
    expect(JSON.stringify(c.logs)).not.toContain(fixtures.authToken);
  });
});
