import {
  AccessDeniedError,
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
  checkedToken,
  connector,
  listSubscriptionIds,
  PACING,
  readCharges,
  readSnapshot,
  readSubscriptions,
  reasonOf,
  rechargeError,
  toChargeRow,
  toSubscriptionRow,
} from "../src/index.ts";
import recorded from "./fixtures/recordings.json";
import { type RechargeFixtures, replayRecharge, type Seen } from "./replay.ts";

const fixtures = recorded as unknown as RechargeFixtures;
const TOKEN = "demo-recharge-token";
const STORE = { currency: "USD", timeZone: "America/Los_Angeles" };

beforeAll(() => {
  PACING.intervalMs = 0;
  PACING.retryAfter429Ms = 0;
});

/** The fixtures with the token's information or store changed. */
function withToken(over: { scopes?: string[]; expires_at?: string | null; storeId?: number }) {
  const base = fixtures.tokens[TOKEN] as {
    token_information: { token_information: Record<string, unknown> };
    store: { store: Record<string, unknown> };
  };
  return {
    ...fixtures,
    tokens: {
      [TOKEN]: {
        token_information: {
          token_information: {
            ...base.token_information.token_information,
            ...(over.scopes ? { scopes: over.scopes } : {}),
            ...("expires_at" in over ? { expires_at: over.expires_at } : {}),
          },
        },
        store: { store: { ...base.store.store, ...(over.storeId ? { id: over.storeId } : {}) } },
      },
    },
  };
}

function ctx(opts: { fixtures?: RechargeFixtures; seen?: Seen[]; maxPage?: number } = {}) {
  return testContext({
    config: { storeId: "90001" },
    credentials: { apiToken: TOKEN },
    http: replayRecharge(opts.fixtures ?? fixtures, opts.seen ?? [], opts.maxPage),
    accountTimeZone: "America/New_York",
  });
}

const incremental = (cursor: string | null = null): ReadRequest => ({
  window: { from: "2026-10-16", to: "2026-12-14" },
  mode: "incremental",
  state:
    cursor === null
      ? null
      : {
          cursor,
          backfilledFrom: null,
          lastSuccessAt: null,
          status: "ok",
          consecutiveFailures: 0,
          notBefore: null,
          lastFullAt: null,
          liveIdsAt: null,
          liveIdsTriedAt: null,
        },
});

describe("the token", () => {
  it("is read with its expiry when it has exactly the read scopes", async () => {
    const seen: Seen[] = [];
    await expect(checkedToken(ctx({ seen }), new Date("2026-12-14T00:00:00Z"))).resolves.toEqual({
      scopes: ["read_subscriptions", "read_orders", "read_store"],
      expiresAt: "2027-03-01T00:00:00.000Z",
    });
    expect(seen[0]?.version).toBe("2021-11");
  });

  it("is refused with a write scope, or without one of the three read scopes", async () => {
    const write = withToken({
      scopes: ["read_subscriptions", "read_orders", "read_store", "write_subscriptions"],
    });
    await expect(checkedToken(ctx({ fixtures: write }))).rejects.toThrow(/write_subscriptions/);
    const missing = withToken({ scopes: ["read_subscriptions", "read_store"] });
    await expect(checkedToken(ctx({ fixtures: missing }))).rejects.toThrow(/lacks read_orders/);
    await expect(checkedToken(ctx({ fixtures: missing }))).rejects.toBeInstanceOf(PermanentError);
  });

  it("asks for a new one once it has expired, and takes one that never expires", async () => {
    const expired = withToken({ expires_at: "2026-12-01T00:00:00+00:00" });
    await expect(
      checkedToken(ctx({ fixtures: expired }), new Date("2026-12-14T00:00:00Z")),
    ).rejects.toBeInstanceOf(ReauthRequiredError);
    const never = withToken({ expires_at: null });
    await expect(checkedToken(ctx({ fixtures: never }))).resolves.toMatchObject({
      expiresAt: null,
    });
  });

  it("is refused for another store than the connection's", async () => {
    const other = withToken({ storeId: 90002 });
    await expect(connector.check(ctx({ fixtures: other }))).rejects.toThrow(/store 90002/);
    await expect(connector.check(ctx())).resolves.toEqual({ ok: true });
  });

  it("lists the one store it reaches, with no zone of its own: days are the brand's", async () => {
    const c = ctx();
    await expect(connector.listAccounts?.(c)).resolves.toEqual([
      { id: "90001", name: "Demo Subscriptions Store", timeZone: null, currency: "USD" },
    ]);
  });
});

describe("errors", () => {
  it("sorts each status into the SDK's errors", () => {
    expect(rechargeError(401, "{}", null)).toBeInstanceOf(ReauthRequiredError);
    expect(rechargeError(403, '{"errors":"scope"}', null)).toBeInstanceOf(AccessDeniedError);
    const limited = rechargeError(429, "", "1");
    expect(limited).toBeInstanceOf(RateLimitedError);
    // Recharge's advice: sleep at least 2 seconds.
    expect((limited as RateLimitedError).retryAfterSeconds).toBe(2);
    expect(rechargeError(503, "", null)).toBeInstanceOf(TransientError);
    expect(rechargeError(422, '{"errors":{"updated_at_min":"bad"}}', null).message).toBe(
      "Recharge 422: updated_at_min",
    );
  });

  it("sends a call again after a 429, and gives up after a 401", async () => {
    let calls = 0;
    const replay = replayRecharge(fixtures);
    const c = testContext({
      config: { storeId: "90001" },
      credentials: { apiToken: TOKEN },
      accountTimeZone: "America/New_York",
      http: async (req) => {
        calls += 1;
        if (calls === 1) return new Response("{}", { status: 429 });
        return replay(req);
      },
    });
    await expect(checkedToken(c)).resolves.toMatchObject({ expiresAt: expect.any(String) });
    expect(calls).toBe(2);
    const refused = testContext({
      config: { storeId: "90001" },
      credentials: { apiToken: "demo-wrong-token" },
      http: replayRecharge(fixtures),
    });
    await expect(connector.check(refused)).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it("never puts the token in a log line or an error", async () => {
    const c = ctx({ fixtures: withToken({ scopes: ["write_orders"] }) });
    const error = await connector.check(c).catch((e: Error) => e);
    expect(String((error as Error).message)).not.toContain(TOKEN);
    expect(JSON.stringify(c.logs)).not.toContain(TOKEN);
  });
});

describe("subscriptions", () => {
  it("keep no customer data, only the fields reported on", () => {
    const row = toSubscriptionRow(fixtures.subscriptions[1], "America/New_York", STORE);
    const text = JSON.stringify(row);
    for (const leak of ["6200002", "6100002", "utm", "Demo free text", "Demo gift note"]) {
      expect(text).not.toContain(leak);
    }
    expect(row).toEqual({
      date: "2026-12-05",
      subscriptionId: "70002",
      happenedAt: "2026-12-05T20:00:00.000Z",
      createdAt: "2026-09-15T17:00:00.000Z",
      canceledAt: "2026-12-05T20:00:00.000Z",
      status: "cancelled", // us-english-ignore: Recharge's own value
      cancellationReason: "Too much coffee",
      productId: "7001",
      variantId: "8002",
      productTitle: "Demo Coffee",
      variantTitle: "Ground",
      intervalUnit: "week",
      intervalFrequency: 2,
      isPrepaid: false,
      price: "16.5",
      quantity: 1,
      currency: "USD",
      storeTimeZone: "America/Los_Angeles",
    });
  });

  it("are dated their last change's day in the connection's zone, with '' for no product", () => {
    // 03:30 UTC on the 12th is the evening of the 11th in New York.
    const row = toSubscriptionRow(fixtures.subscriptions[4], "America/New_York", STORE);
    expect(row).toMatchObject({ date: "2026-12-11", productId: "", variantId: "" });
    const cad = toSubscriptionRow(fixtures.subscriptions[2], "America/New_York", STORE);
    expect(cad).toMatchObject({ currency: "CAD", isPrepaid: true, intervalFrequency: 3 });
  });

  it("refuse a timestamp without an offset rather than guess its zone", () => {
    const naive = { ...fixtures.subscriptions[0], updated_at: "2026-12-10T12:00:00" };
    expect(() => toSubscriptionRow(naive, "UTC", STORE)).toThrow(/without a time zone offset/);
  });

  it("read from the window's start on a first read, then from the last read's start less two days", async () => {
    const seen: Seen[] = [];
    const first = await readSubscriptions(ctx({ seen }), incremental());
    const list = seen.find((s) => s.path === "/subscriptions");
    expect(list?.params).toMatchObject({
      updated_at_min: "2026-10-15T00:00:00",
      sort_by: "updated_at-asc",
      limit: "250",
    });
    expect(first.rows.map((r) => r.subscriptionId).sort()).toEqual([
      "70001",
      "70002",
      "70003",
      "70005",
    ]);
    expect(first.cursor).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const later: Seen[] = [];
    const next = await readSubscriptions(
      ctx({ seen: later }),
      incremental("2026-12-11T06:00:00.000Z"),
    );
    expect(later.find((s) => s.path === "/subscriptions")?.params.updated_at_min).toBe(
      "2026-12-09T06:00:00",
    );
    expect(next.rows.map((r) => r.subscriptionId).sort()).toEqual(["70001", "70005"]);
  });

  it("backfill by the day each last changed, and the oldest window reads everything before it", async () => {
    const window = { from: "2026-08-01", to: "2026-08-30" };
    const middle = await readSubscriptions(ctx(), { window, mode: "backfill", state: null });
    expect(middle.rows.map((r) => r.subscriptionId)).toEqual(["70006"]);
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - 3659 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const seen: Seen[] = [];
    const oldest = await readSubscriptions(ctx({ seen }), {
      window: { from, to: "2025-12-31" },
      mode: "backfill",
      state: null,
    });
    expect(seen.find((s) => s.path === "/subscriptions")?.params.updated_at_min).toBeUndefined();
    expect(oldest.rows.map((r) => r.subscriptionId)).toEqual(["70004"]);
  });

  it("page by cursor alone after the first request", async () => {
    const seen: Seen[] = [];
    const { rows } = await readSubscriptions(ctx({ seen, maxPage: 2 }), incremental());
    expect(rows).toHaveLength(4);
    const pages = seen.filter((s) => s.path === "/subscriptions");
    expect(pages.length).toBeGreaterThan(1);
    expect(Object.keys(pages[1]?.params ?? {}).sort()).toEqual(["cursor", "limit"]);
  });

  it("list every id the store still has, of any status, for the weekly pass", async () => {
    const ids: string[] = [];
    for await (const id of listSubscriptionIds(ctx({ maxPage: 4 }))) ids.push(id);
    expect(ids.sort()).toEqual(["70001", "70002", "70003", "70004", "70005", "70006"]);
  });
});

describe("cancellation reasons", () => {
  it("are one trimmed line of at most 200 characters, or null", () => {
    expect(reasonOf("  Too much\n\tcoffee ")).toBe("Too much coffee");
    expect(reasonOf("   ")).toBeNull();
    expect(reasonOf(null)).toBeNull();
    expect(reasonOf("é".repeat(300))).toHaveLength(200);
  });
});

describe("charges", () => {
  it("land only when they took money, with lines net of their tax", async () => {
    const { rows } = await readCharges(ctx(), incremental());
    expect(rows.map((r) => r.chargeId).sort()).toEqual(["50001", "50002", "50006"]);
    const partly = rows.find((r) => r.chargeId === "50002");
    expect(partly).toEqual({
      date: "2026-11-20",
      chargeId: "50002",
      processedAt: "2026-11-20T19:00:00.000Z",
      chargeType: "checkout",
      status: "partially_refunded",
      currency: "USD",
      subtotalPrice: "57",
      totalDiscounts: "0",
      totalTax: "0",
      shipping: "2.5",
      totalRefunds: "10",
      totalPrice: "59.5",
      subscriptionLines: "45",
      onetimeLines: "12",
      storeTimeZone: "America/Los_Angeles",
    });
    expect(rows.find((r) => r.chargeId === "50001")?.subscriptionLines).toBe("32.4");
    expect(JSON.stringify(rows)).not.toMatch(/demo\.person|9800000|Demo Street|6200001/);
  });

  it("are dated the processed day in the connection's zone", () => {
    // 04:00 UTC on the 3rd is the night of the 2nd in New York.
    expect(toChargeRow(fixtures.charges[5], "America/New_York", STORE)?.date).toBe("2026-12-02");
    expect(toChargeRow(fixtures.charges[2], "UTC", STORE)).toBeNull();
  });

  it("backfill by when they were processed", async () => {
    const seen: Seen[] = [];
    const { rows } = await readCharges(ctx({ seen }), {
      window: { from: "2026-08-01", to: "2026-08-30" },
      mode: "backfill",
      state: null,
    });
    expect(rows.map((r) => r.chargeId)).toEqual(["50005"]);
    expect(seen.find((s) => s.path === "/charges")?.params).toMatchObject({
      processed_at_min: "2026-07-31T00:00:00",
      processed_at_max: "2026-08-31T23:59:59",
    });
  });
});

describe("amounts", () => {
  it("stay exact, from strings or numbers, and refuse anything else", () => {
    expect(amount("18.00", "x")).toBe("18");
    expect(amount(9.99, "x")).toBe("9.99");
    expect(amount(null, "x")).toBe("0");
    expect(amount("000.000", "x")).toBe("0");
    expect(amount("007.50", "x")).toBe("7.5");
    expect(() => amount(`1.${"0".repeat(50_000)}1`, "x")).toThrow(/beyond/);
    expect(() => amount("-1.00", "x")).toThrow(PermanentError);
    expect(() => amount("1e3", "x")).toThrow(PermanentError);
  });
});

describe("the snapshot", () => {
  it("counts each active subscription once, by product, interval and currency", async () => {
    const rows = await readSnapshot(ctx({ maxPage: 2 }), { from: "2026-12-14", to: "2026-12-14" });
    const sorted = [...rows].sort((a, b) => (a.productId < b.productId ? -1 : 1));
    expect(sorted).toEqual([
      {
        date: "2026-12-14",
        productId: "",
        intervalUnit: "month",
        intervalFrequency: 1,
        currency: "USD",
        activeSubscriptions: 1,
        activeQuantity: 1,
        activePrice: "9.99",
        storeTimeZone: "America/Los_Angeles",
      },
      {
        date: "2026-12-14",
        productId: "7001",
        intervalUnit: "month",
        intervalFrequency: 1,
        currency: "USD",
        activeSubscriptions: 2,
        activeQuantity: 3,
        activePrice: "54",
        storeTimeZone: "America/Los_Angeles",
      },
      {
        date: "2026-12-14",
        productId: "7002",
        intervalUnit: "month",
        intervalFrequency: 3,
        currency: "CAD",
        activeSubscriptions: 1,
        activeQuantity: 1,
        activePrice: "45",
        storeTimeZone: "America/Los_Angeles",
      },
    ]);
  });
});
