import { z } from "zod";
import { describe, expect, it } from "vitest";
import {
  ContractViolationError,
  defineConnector,
  defineStream,
  QuotaExhaustedError,
  runSync,
  type ConnectorDefinition,
} from "../src/index.ts";
import {
  fakeAdsConnector,
  fakeAdsServer,
  MemoryDestination,
  recordedHttp,
  testContext,
} from "../src/testing/index.ts";

const base = { today: "2026-12-07", now: () => "2026-12-07T12:00:00Z", sleep: async () => {} };
const ctx = (http = fakeAdsServer().handler, apiToken = "test-token-123") =>
  testContext({ config: { accountId: "1234" }, credentials: { apiToken }, http });
const sync = (c: ReturnType<typeof ctx>, dest = new MemoryDestination(), state = null) =>
  runSync(fakeAdsConnector, "ad_performance_daily", c, dest, {
    ...base,
    mode: "incremental",
    state,
  });

describe("runSync", () => {
  it("retries transient errors and rate limits, then succeeds", async () => {
    const server = fakeAdsServer({ fail: [503, 429] });
    const result = await sync(ctx(server.handler));
    expect(result.state.status).toBe("ok");
    expect(server.requests).toHaveLength(3);
  });

  it("stops at once and asks for reconnection on a 401", async () => {
    const server = fakeAdsServer();
    const result = await sync(ctx(server.handler, "revoked-token-999"));
    expect(result.state).toMatchObject({ status: "reauth_required", consecutiveFailures: 1 });
    expect(server.requests).toHaveLength(1);
  });

  it("gives up after five attempts", async () => {
    const server = fakeAdsServer({ fail: [500, 500, 500, 500, 500, 500] });
    const result = await sync(ctx(server.handler));
    expect(result.state.status).toBe("failing");
    expect(server.requests).toHaveLength(5);
  });

  it("holds the write when a read comes back empty over existing rows", async () => {
    const dest = new MemoryDestination();
    const first = await sync(ctx(), dest);
    const before = dest.snapshot();
    const second = await runSync(
      fakeAdsConnector,
      "ad_performance_daily",
      ctx(fakeAdsServer({ empty: true }).handler),
      dest,
      { ...base, mode: "incremental", state: first.state },
    );
    expect(second.windows[0]?.held).toMatch(/0 rows/);
    expect(second.state.status).toBe("failing");
    expect(dest.snapshot()).toBe(before);
  });

  it("replays recorded responses and refuses unrecorded requests", async () => {
    const http = recordedHttp([
      { url: "https://fake-ads.test/v1/accounts/1234", body: { id: "1234" } },
    ]);
    expect(await fakeAdsConnector.check(ctx(http))).toEqual({ ok: true });
    const result = await sync(ctx(http));
    expect(String(result.error)).toMatch(/No recording for GET/);
  });
});

describe("contract violations", () => {
  const row = z.object({ date: z.string(), id: z.string() });
  const broken = (rows: unknown[]): ConnectorDefinition =>
    ({
      ...fakeAdsConnector,
      streams: [
        defineStream({
          name: "broken",
          grain: "day",
          timeZone: "utc",
          rowSchema: row,
          key: ["id"],
          read: async () => ({ rows: rows as z.infer<typeof row>[], cursor: null }),
        }),
      ],
    }) as ConnectorDefinition;
  const run = (rows: unknown[]) =>
    runSync(broken(rows), "broken", ctx(), new MemoryDestination(), {
      ...base,
      mode: "incremental",
      state: null,
    });

  it("rejects rows outside the window", async () => {
    const r = await run([{ date: "2020-01-01", id: "a" }]);
    expect(r.error).toBeInstanceOf(ContractViolationError);
  });

  it("rejects duplicate keys within a date", async () => {
    const r = await run([
      { date: "2026-12-01", id: "a" },
      { date: "2026-12-01", id: "a" },
    ]);
    expect(String(r.error)).toMatch(/Duplicate row/);
  });

  it("rejects rows that fail the row schema", async () => {
    const r = await run([{ date: "2026-12-01" }]);
    expect(String(r.error)).toMatch(/rowSchema/);
  });
});

describe("quotas and shared budgets", () => {
  const quotaStream = (calls: { n: number }) =>
    ({
      ...fakeAdsConnector,
      streams: [
        defineStream({
          name: "quota",
          grain: "day",
          timeZone: "utc",
          rowSchema: z.object({ date: z.string() }),
          key: ["date"],
          read: async (c) => {
            calls.n++;
            c.reportUsage({ scope: "account", usedPercent: 100 });
            throw new QuotaExhaustedError("property tokens used", "2026-12-08T08:00:00Z");
          },
        }),
      ],
    }) as ConnectorDefinition;

  it("stops on an exhausted quota without retrying or counting a failure", async () => {
    const calls = { n: 0 };
    const c = ctx();
    const run = (state: Parameters<typeof runSync>[4]["state"]) =>
      runSync(quotaStream(calls), "quota", c, new MemoryDestination(), {
        ...base,
        mode: "incremental",
        state,
      });
    const first = await run(null);
    const second = await run(first.state);
    expect(calls.n).toBe(2);
    expect(second.state).toMatchObject({
      status: "quota_exhausted",
      consecutiveFailures: 0,
      notBefore: "2026-12-08T08:00:00Z",
    });
    expect(c.usage).toHaveLength(2);
  });

  it("accepts a budget shared by app or account, and nothing else", () => {
    const withShared = (sharedBy: string) =>
      defineConnector({
        ...fakeAdsConnector,
        rateLimit: { concurrency: 1, sharedBy },
      } as ConnectorDefinition);
    expect(() => withShared("app")).not.toThrow();
    expect(() => withShared("account")).not.toThrow();
    expect(() => withShared("planet")).toThrow(/sharedBy/);
  });
});
