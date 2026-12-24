import {
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type ReadRequest,
} from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, describe, expect, it } from "vitest";
import {
  amount,
  API_URL,
  CLOCK,
  connector,
  instantOf,
  intervalOf,
  lineIdOf,
  PAGING,
  readFilter,
  readSite,
  readSnapshot,
  readSubscriptions,
  reasonOf,
  SITE_QUERY,
  skioError,
  skioQuery,
  SUBSCRIPTIONS_QUERY,
  toSubscriptionRows,
} from "../src/index.ts";
import recorded from "./fixtures/recordings.json";
import { replaySkio, shape, type Seen, type SkioFixtures } from "./replay.ts";

const fixtures = recorded as unknown as SkioFixtures;
const SITE = "5a1e0000-0000-4000-8000-000000000001";
const STORE = { currency: "USD", timeZone: "America/Chicago" };

beforeAll(() => {
  CLOCK.now = () => new Date("2026-12-20T18:00:00Z");
});

function ctx(opts: { fixtures?: SkioFixtures; seen?: Seen[]; token?: string } = {}) {
  return testContext({
    config: { siteId: SITE },
    credentials: { apiToken: opts.token ?? fixtures.token },
    http: replaySkio(opts.fixtures ?? fixtures, opts.seen ?? []),
    accountTimeZone: "America/New_York",
  });
}

const state = (cursor: string) => ({
  cursor,
  backfilledFrom: null,
  lastSuccessAt: null,
  status: "ok" as const,
  consecutiveFailures: 0,
  notBefore: null,
  lastFullAt: null,
  liveIdsAt: null,
  liveIdsTriedAt: null,
});
const incremental = (cursor: string | null = null): ReadRequest => ({
  window: { from: "2026-10-22", to: "2026-12-20" },
  mode: "incremental",
  state: cursor === null ? null : state(cursor),
});

/** A copy of one fixture subscription with fields changed. */
function subscription(index: number, over: Record<string, unknown> = {}) {
  return { ...(fixtures.subscriptions[index] as Record<string, unknown>), ...over };
}

describe("the store and token", () => {
  it("posts queries with the token as Authorization: API <token>", async () => {
    const sent: Request[] = [];
    const c = ctx();
    const replay = c.http;
    await readSite({
      ...c,
      http: async (req) => {
        sent.push(req.clone());
        return replay(req);
      },
    });
    expect(sent[0]?.url).toBe(API_URL);
    expect(sent[0]?.method).toBe("POST");
    expect(sent[0]?.headers.get("Authorization")).toBe("API demo-skio-token");
    expect(await sent[0]?.json()).toEqual({ query: SITE_QUERY, variables: {} });
  });

  it("reads the store through its subscriptions or, with none yet, its products", async () => {
    const site = { id: SITE, currency: "USD", timeZone: "America/Chicago" };
    await expect(readSite(ctx())).resolves.toEqual(site);
    await expect(readSite(ctx({ fixtures: { ...fixtures, subscriptions: [] } }))).resolves.toEqual(
      site,
    );
    const empty = { ...fixtures, subscriptions: [], products: [] };
    await expect(readSite(ctx({ fixtures: empty }))).rejects.toThrow(
      /no subscriptions or products/,
    );
    const noZone = { ...fixtures, site: { ...fixtures.site, ianaTimezone: null } };
    await expect(readSite(ctx({ fixtures: noZone }))).resolves.toMatchObject({ timeZone: null });
  });

  it("lists the one store a token reaches, in the brand's zone", async () => {
    await expect(connector.listAccounts?.(ctx())).resolves.toEqual([
      { id: SITE, name: "Skio store 5a1e0000", timeZone: null, currency: "USD" },
    ]);
    await expect(connector.check(ctx())).resolves.toEqual({ ok: true });
  });

  it("asks for a new token when Skio refuses it", async () => {
    await expect(readSite(ctx({ token: "revoked" }))).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it("refuses a token for another store than the connection's", async () => {
    const other = {
      ...fixtures,
      site: { ...fixtures.site, id: "5a1e0000-0000-4000-8000-000000000002" },
    };
    await expect(connector.check(ctx({ fixtures: other }))).rejects.toThrow(/another store/);
    await expect(readSubscriptions(ctx({ fixtures: other }), incremental())).rejects.toBeInstanceOf(
      PermanentError,
    );
  });
});

describe("errors", () => {
  it("sorts Skio's errors, sent with HTTP 200 or a status", () => {
    expect(skioError(200, "access-denied", null)).toBeInstanceOf(ReauthRequiredError);
    expect(skioError(200, "Authentication hook unauthorized this request", null)).toBeInstanceOf(
      ReauthRequiredError,
    );
    expect(skioError(401, "", null)).toBeInstanceOf(ReauthRequiredError);
    const limited = skioError(429, "", "12");
    expect(limited).toBeInstanceOf(RateLimitedError);
    expect((limited as RateLimitedError).retryAfterSeconds).toBe(12);
    expect(skioError(200, "rate limit exceeded", null)).toBeInstanceOf(RateLimitedError);
    expect(skioError(200, "internal error", null)).toBeInstanceOf(TransientError);
    expect(skioError(503, "", null)).toBeInstanceOf(TransientError);
    expect(skioError(200, "validation-failed", null)).toBeInstanceOf(PermanentError);
    expect(skioError(200, "depth-limit-exceeded", null)).toBeInstanceOf(PermanentError);
  });

  it("keeps an error's code, never the body", async () => {
    const http = async () =>
      Response.json({
        errors: [
          { message: "field 'x' not found", extensions: { code: "validation-failed", path: "$" } },
        ],
      });
    const error = await skioQuery({ ...ctx(), http }, SITE_QUERY, {}, "store").catch((e) => e);
    expect(error).toBeInstanceOf(PermanentError);
    expect((error as Error).message).toBe("Skio 200: validation-failed");
  });

  it("refuses to send anything but a query", async () => {
    const seen: Seen[] = [];
    await expect(
      skioQuery(
        ctx({ seen }),
        `${"mutation"} { cancelSubscription(input: {}) { ok } }`,
        {},
        "a change",
      ),
    ).rejects.toThrow(/only reads/);
    expect(seen).toEqual([]);
  });

  it("refuses a time without an offset rather than guess its zone", () => {
    expect(instantOf("2026-12-05T14:30:00-05:00", "t")).toBe("2026-12-05T19:30:00.000Z");
    expect(instantOf(null, "t")).toBeNull();
    expect(() => instantOf("2026-12-05T14:30:00", "t")).toThrow(/without a time zone offset/);
  });
});

describe("the query", () => {
  it("asks for nothing about a customer, and never the customer's own words", () => {
    for (const field of [
      "StorefrontUser",
      "ShippingAddress",
      "PaymentMethod",
      "Orders",
      "note",
      "email",
      "customAttributes",
      "otherReasonBody",
      "rebuttal",
    ]) {
      expect(SUBSCRIPTIONS_QUERY).not.toMatch(new RegExp(`\\b${field}\\b`));
    }
  });

  it("stays within Skio's four levels and 100 fields", () => {
    for (const query of [SITE_QUERY, SUBSCRIPTIONS_QUERY]) {
      const { depth, fields } = shape(query);
      expect(depth).toBeLessThanOrEqual(4);
      expect(fields).toBeLessThanOrEqual(100);
    }
  });
});

describe("subscriptions", () => {
  it("reads one row per line changed in the trailing two months, built field by field", async () => {
    const { rows, cursor } = await readSubscriptions(ctx(), incremental());
    expect(cursor).toBe("2026-12-20T18:00:00.000Z");
    const byId = Object.fromEntries(rows.map((r) => [r.subscriptionId, r]));
    // The 2019 and 2024 subscriptions last changed long before the window.
    expect(Object.keys(byId).sort()).toEqual([
      "310001",
      "310002",
      "310003",
      "310004",
      "310005",
      "310006",
      "310009",
    ]);
    expect(byId["310001"]).toEqual({
      date: "2026-12-10",
      subscriptionId: "310001",
      happenedAt: "2026-12-10T12:00:00.000Z",
      createdAt: "2026-03-02T15:04:05.000Z",
      canceledAt: null,
      status: "active",
      cancellationReason: null,
      productId: "2001",
      variantId: "4001",
      productTitle: "Morning Blend Coffee",
      variantTitle: "12 oz",
      intervalUnit: "month",
      intervalFrequency: 1,
      isPrepaid: false,
      price: "29.99",
      quantity: 2,
      currency: "USD",
      storeTimeZone: "America/Chicago",
    });
    // A removed line cancels its own row on the day it was removed, with no reason.
    expect(byId["310002"]).toMatchObject({
      status: "cancelled", // us-english-ignore: the column's own value
      canceledAt: "2026-11-20T09:30:00.000Z",
      cancellationReason: null,
      price: "15",
    });
    // The latest cancel flow's reason, one line, trimmed; never the customer's own words.
    expect(byId["310003"]).toMatchObject({
      status: "cancelled", // us-english-ignore: the column's own value
      canceledAt: "2026-12-05T19:30:00.000Z",
      cancellationReason: "I have too much product",
      intervalUnit: "week",
      intervalFrequency: 2,
    });
    // Paused stays paused; a year is 12 months.
    expect(byId["310004"]).toMatchObject({
      status: "paused",
      intervalUnit: "month",
      intervalFrequency: 12,
      isPrepaid: true,
      price: "300",
    });
    // In dunning or under review: still live.
    expect(byId["310005"]).toMatchObject({
      status: "active",
      currency: "CAD",
      price: "12.333333",
      intervalUnit: "day",
      intervalFrequency: 30,
    });
    expect(byId["310006"]).toMatchObject({ status: "active", date: "2026-12-19" });
    // Found by its line's change, though the subscription itself last changed in January.
    expect(byId["310009"]).toMatchObject({
      happenedAt: "2026-12-12T17:45:00.000Z",
      date: "2026-12-12",
      quantity: 4,
    });
    const text = JSON.stringify(rows);
    for (const leak of ["example.com", "Sam here", "side door", "555", "gift_message", "Pat"]) {
      expect(text).not.toContain(leak);
    }
  });

  it("reads changes since the last read less two days, and never less than the trailing window", () => {
    const since = (request: ReadRequest) =>
      (readFilter(request) as { _or: [{ updatedAt: { _gte?: string } }] })._or[0].updatedAt._gte;
    expect(since(incremental())).toBe("2026-10-21T00:00:00.000Z");
    // A recent cursor: the trailing two months still reach further back.
    expect(since(incremental("2026-12-19T18:00:00Z"))).toBe("2026-10-21T00:00:00.000Z");
    // A cursor older than the window: from it, less two days.
    expect(since(incremental("2026-09-01T06:00:00Z"))).toBe("2026-08-30T06:00:00.000Z");
    expect(readFilter(incremental())).toEqual({
      _or: [
        { updatedAt: { _gte: "2026-10-21T00:00:00.000Z" } },
        { SubscriptionLines: { updatedAt: { _gte: "2026-10-21T00:00:00.000Z" } } },
      ],
    });
  });

  it("backfills by the day each last changed, the oldest window reading everything before it", async () => {
    const middle: ReadRequest = {
      window: { from: "2023-11-01", to: "2024-03-01" },
      mode: "backfill",
      state: state("2026-12-20T18:00:00.000Z"),
    };
    const got = await readSubscriptions(ctx(), middle);
    expect(got.rows.map((r) => r.subscriptionId)).toEqual(["310008"]);
    expect(got.rows[0]).toMatchObject({
      status: "cancelled", // us-english-ignore: the column's own value
      canceledAt: "2024-02-01T23:30:00.000Z",
      cancellationReason: null,
      intervalFrequency: 2,
    });
    // A backfill keeps the cursor it found.
    expect(got.cursor).toBe("2026-12-20T18:00:00.000Z");
    const oldest: ReadRequest = {
      window: { from: "2016-12-10", to: "2017-03-01" },
      mode: "backfill",
      state: null,
    };
    expect(readFilter(oldest)).toEqual({
      _or: [
        { updatedAt: { _lte: "2017-03-02T23:59:59.000Z" } },
        { SubscriptionLines: { updatedAt: { _lte: "2017-03-02T23:59:59.000Z" } } },
      ],
    });
  });

  it("pages by id, so a subscription changing mid-read is never skipped", async () => {
    const seen: Seen[] = [];
    PAGING.size = 2;
    const paged = await readSubscriptions(ctx({ seen }), incremental()).finally(() => {
      PAGING.size = 100;
    });
    const whole = await readSubscriptions(ctx(), incremental());
    expect(paged.rows).toEqual(whole.rows);
    const pages = seen.filter((s) => s.operation === "SkioSubscriptions");
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[1]?.variables.where).toMatchObject({
      _and: [expect.anything(), { id: { _gt: expect.stringMatching(/^50000000-/) } }],
    });
  });

  it("stops at a line without a numeric Shopify id, rather than loosen the column", () => {
    expect(lineIdOf("gid://shopify/SubscriptionLine/2358763311", "a line")).toBe("2358763311");
    for (const raw of [
      null,
      undefined,
      "gid://shopify/SubscriptionLine/0b5a7c1e-2d3f-4a5b-8c9d-1e2f3a4b5c6d",
      "gid://shopify/SubscriptionContract/123",
      "310001",
    ]) {
      expect(() => lineIdOf(raw, "a line")).toThrow(/numeric Shopify subscription line id/);
    }
    const line = (subscription(0).SubscriptionLines as Record<string, unknown>[])[0];
    const raw = subscription(0, { SubscriptionLines: [{ ...line, platformId: null }] });
    expect(() => toSubscriptionRows(raw, "UTC", STORE)).toThrow(PermanentError);
  });

  it("refuses a status or interval it doesn't know", () => {
    expect(() => toSubscriptionRows(subscription(0, { status: "EXPIRED" }), "UTC", STORE)).toThrow(
      /status EXPIRED/,
    );
    expect(() => toSubscriptionRows(subscription(0, { status: "toString" }), "UTC", STORE)).toThrow(
      /status toString/,
    );
    expect(() =>
      toSubscriptionRows(subscription(0, { BillingPolicy: null }), "UTC", STORE),
    ).toThrow(/no billing interval/);
    expect(intervalOf("YEAR", 2, "s")).toEqual({ intervalUnit: "month", intervalFrequency: 24 });
    expect(() => intervalOf("FORTNIGHT", 1, "s")).toThrow(/interval FORTNIGHT/);
    expect(() => intervalOf("MONTH", 0, "s")).toThrow(/interval count/);
  });

  it("cancels a row on the earlier of the subscription's cancellation and the line's removal", () => {
    const line = (subscription(1).SubscriptionLines as Record<string, unknown>[])[0];
    const removedFirst = subscription(1, {
      SubscriptionLines: [{ ...line, removedAt: "2026-11-01T00:00:00+00:00" }],
    });
    expect(toSubscriptionRows(removedFirst, "UTC", STORE)[0]).toMatchObject({
      canceledAt: "2026-11-01T00:00:00.000Z",
      cancellationReason: "I have too much product",
    });
    // A subscription reactivated: its old cancellation and reason no longer count.
    const reactivated = subscription(1, { status: "ACTIVE" });
    expect(toSubscriptionRows(reactivated, "UTC", STORE)[0]).toMatchObject({
      status: "active",
      canceledAt: null,
      cancellationReason: null,
    });
  });

  it("keeps amounts exact and reasons as short categories", () => {
    expect(amount(29.99, "p")).toBe("29.99");
    expect(amount(12.5, "p")).toBe("12.5");
    expect(amount("007.100", "p")).toBe("7.1");
    expect(amount(null, "p")).toBe("0");
    expect(() => amount(-1, "p")).toThrow(/isn't an amount/);
    expect(() => amount(2e21, "p")).toThrow(/isn't an amount/);
    expect(() => amount("1.1234567", "p")).toThrow(/beyond/);
    expect(reasonOf("  Too\n\texpensive ")).toBe("Too expensive");
    expect(reasonOf("   ")).toBeNull();
    expect(reasonOf(null)).toBeNull();
    expect(reasonOf("x".repeat(300))).toHaveLength(200);
  });
});

describe("the snapshot", () => {
  it("counts the live lines of active, failed and under-review subscriptions", async () => {
    const seen: Seen[] = [];
    const rows = await readSnapshot(ctx({ seen }), { from: "2026-12-20", to: "2026-12-20" });
    expect(seen.find((s) => s.operation === "SkioSubscriptions")?.variables.where).toEqual({
      status: { _in: ["ACTIVE", "FAILED", "UNDER_REVIEW"] },
    });
    const sorted = [...rows].sort((a, b) =>
      `${a.productId}${a.intervalUnit}`.localeCompare(`${b.productId}${b.intervalUnit}`),
    );
    expect(sorted).toEqual([
      // Lines 310001 (2 at 29.99), 310006 (1 at 32) and 310007 (1 at 29.99); the removed tea line
      // and the paused and canceled subscriptions aren't counted.
      {
        date: "2026-12-20",
        productId: "2001",
        intervalUnit: "month",
        intervalFrequency: 1,
        currency: "USD",
        activeSubscriptions: 3,
        activeQuantity: 4,
        activePrice: "121.97",
        storeTimeZone: "America/Chicago",
      },
      {
        date: "2026-12-20",
        productId: "2005",
        intervalUnit: "day",
        intervalFrequency: 30,
        currency: "CAD",
        activeSubscriptions: 1,
        activeQuantity: 3,
        activePrice: "36.999999",
        storeTimeZone: "America/Chicago",
      },
      {
        date: "2026-12-20",
        productId: "2005",
        intervalUnit: "week",
        intervalFrequency: 4,
        currency: "USD",
        activeSubscriptions: 1,
        activeQuantity: 4,
        activePrice: "39",
        storeTimeZone: "America/Chicago",
      },
    ]);
  });
});
