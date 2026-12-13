import {
  AccessDeniedError,
  discoverAccounts,
  loginIdentity,
  runSync,
} from "@backcast/connectors-sdk";
import {
  describeConnectorContract,
  MemoryDestination,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connector, defaultConversionMetric, listKlaviyoMetrics } from "../src/index.ts";
import recordings from "./fixtures/recordings.json" with { type: "json" };
import { replay, type Exchange } from "./replay.ts";

// The timeframe's end is clamped to now, so the clock is fixed to the fixtures' day.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T12:00:00.000Z") });
});
afterAll(() => {
  vi.useRealTimers();
});

const context = (accountId = "XyZ9Ab") =>
  testContext({
    config: { accountId },
    credentials: { apiKey: "pk_fixture0000000000000000000000000000" },
    http: replay(recordings as Exchange[]).http,
    accountTimeZone: "America/New_York",
  });

describeConnectorContract(connector, { today: "2026-12-07", context: () => context() });

const sync = async (stream: string) => {
  const dest = new MemoryDestination();
  const ctx = context();
  const result = await runSync(connector, stream, ctx, dest, {
    today: "2026-12-07",
    mode: "incremental",
    state: null,
    now: () => "2026-12-07T12:00:00.000Z",
    sleep: async () => {},
  });
  expect(result.error).toBeUndefined();
  return dest.rows(ctx.connectionId, stream);
};

describe("klaviyo rows", () => {
  it("dates each campaign on its send day in the account's zone, messages summed", async () => {
    const rows = await sync("campaign_performance_daily");
    expect(rows).toHaveLength(3);
    expect(rows).toContainEqual({
      date: "2026-12-01",
      campaignId: "CmCm01",
      campaignName: "Cyber Monday Last Call",
      sendChannel: "email",
      recipients: 18195,
      delivered: 18011,
      bounced: 184,
      opens: 8008,
      clicks: 588,
      unsubscribes: 21,
      conversions: 41,
      conversionValue: "2750",
      conversionMetricId: "MtPlc1",
      currency: "USD",
    });
    expect(rows).toContainEqual(
      expect.objectContaining({ campaignId: "CmSms1", sendChannel: "sms", date: "2026-11-27" }),
    );
  });

  it("sums a flow's messages per day and channel, and drops empty days", async () => {
    const rows = await sync("flow_performance_daily");
    expect(rows.map((r) => [r.date, (r as { flowId?: string }).flowId])).toEqual([
      ["2026-12-01", "FlWel1"],
      ["2026-12-02", "FlWel1"],
      ["2026-11-28", "FlAbn1"],
      ["2026-11-28", "FlAbn1"],
    ]);
    expect(rows[0]).toEqual({
      date: "2026-12-01",
      flowId: "FlWel1",
      flowName: "Welcome Series",
      sendChannel: "email",
      recipients: 200,
      delivered: 197,
      bounced: 3,
      opens: 206,
      clicks: 31,
      unsubscribes: 3,
      conversions: 4,
      conversionValue: "295.49",
      conversionMetricId: "MtPlc1",
      currency: "USD",
    });
  });

  it("produces rows the warehouse mappings accept", async () => {
    for (const row of await sync("campaign_performance_daily")) {
      expect(mappings.campaignSendsDaily.safeParse(row).success).toBe(true);
    }
    for (const row of await sync("flow_performance_daily")) {
      expect(mappings.flowSendsDaily.safeParse(row).success).toBe(true);
    }
  });
});

describe("klaviyo accounts and logins", () => {
  it("describes the account the key belongs to", async () => {
    expect(await connector.describeAccount?.(context())).toEqual({
      id: "XyZ9Ab",
      name: "Example Store",
      timeZone: "America/New_York",
      currency: "USD",
    });
    const { credentials, http, log, signal, reportUsage } = context();
    const found = await discoverAccounts(connector, {
      credentials,
      http,
      log,
      signal,
      reportUsage,
    });
    expect(found.accounts.map((a) => a.id)).toEqual(["XyZ9Ab"]);
  });

  it("leaves the identity to the core's fingerprint of the key", async () => {
    const { credentials, http, log, signal, reportUsage } = context();
    expect(await loginIdentity(connector, { credentials, http, log, signal, reportUsage })).toBe(
      null,
    );
  });

  it("lists the account's metrics by name across pages, and finds Placed Order", async () => {
    const metrics = await listKlaviyoMetrics(context());
    expect(metrics).toEqual([
      { id: "MtOpn1", name: "Opened Email", source: "Klaviyo" },
      { id: "MtPlc1", name: "Placed Order", source: "Shopify" },
    ]);
    expect(defaultConversionMetric(metrics)?.id).toBe("MtPlc1");
    expect(defaultConversionMetric(metrics.slice(0, 1))).toBeNull();
  });

  it("refuses a key that belongs to another account", async () => {
    await expect(connector.check(context("Other1"))).rejects.toBeInstanceOf(AccessDeniedError);
  });
});
