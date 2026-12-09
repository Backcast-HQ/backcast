import {
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import {
  addDecimal,
  channelOf,
  classifyKlaviyoError,
  mapCampaignValues,
  mapFlowSeries,
  numberToDecimal,
  timeframe,
} from "../src/index.ts";

describe("timeframe", () => {
  const now = new Date("2026-12-07T12:00:00.000Z");

  it("runs from the account's midnight to the midnight after the last day", () => {
    expect(timeframe({ from: "2026-11-02", to: "2026-11-30" }, "America/New_York", now)).toEqual({
      start: "2026-11-02T00:00:00-05:00",
      end: "2026-12-01T00:00:00-05:00",
    });
  });

  it("uses each end's own offset across a DST change", () => {
    expect(timeframe({ from: "2026-10-31", to: "2026-11-01" }, "America/New_York", now)).toEqual({
      start: "2026-10-31T00:00:00-04:00",
      end: "2026-11-02T00:00:00-05:00",
    });
  });

  it("works east of Greenwich and stops at now", () => {
    expect(timeframe({ from: "2026-12-01", to: "2026-12-07" }, "Australia/Sydney", now)).toEqual({
      start: "2026-12-01T00:00:00+11:00",
      end: "2026-12-07T23:00:00+11:00",
    });
  });
});

const flowSeries = (dateTimes: string[], statistics: Record<string, (number | null)[]>) => ({
  data: {
    attributes: {
      date_times: dateTimes,
      results: [
        { groupings: { flow_id: "F1", flow_message_id: "M1", send_channel: "email" }, statistics },
        {
          groupings: { flow_id: "F1", flow_message_id: "M2", send_channel: "email" },
          statistics,
        },
      ],
    },
  },
});

describe("mapFlowSeries", () => {
  const window = { from: "2026-11-01", to: "2026-11-02" };

  it("reads each bucket as a day in the account's zone, however Klaviyo writes it", () => {
    const rows = mapFlowSeries(
      // The same New York midnights, once with the local offset and once in UTC.
      flowSeries(["2026-11-01T00:00:00-04:00", "2026-11-02T05:00:00+00:00"], {
        recipients: [1, 2],
      }),
      window,
      "America/New_York",
    );
    expect(rows.map((r) => [r.date, r.recipients])).toEqual([
      ["2026-11-01", 2],
      ["2026-11-02", 4],
    ]);
  });

  it("treats a missing or null statistic as nothing, and drops days outside the window", () => {
    const rows = mapFlowSeries(
      flowSeries(["2026-10-31T00:00:00-04:00", "2026-11-01T00:00:00-04:00"], {
        recipients: [7, null],
        conversion_value: [1.5, 0.25],
      }),
      window,
      "America/New_York",
    );
    expect(rows).toEqual([
      expect.objectContaining({ date: "2026-11-01", recipients: 0, conversionValue: "0.5" }),
    ]);
  });

  it("refuses a negative conversion value, which the warehouse would refuse", () => {
    expect(() =>
      mapFlowSeries(
        flowSeries(["2026-11-01T00:00:00-04:00"], { conversion_value: [-12.5] }),
        window,
        "America/New_York",
      ),
    ).toThrow(PermanentError);
  });

  it("refuses a fractional count", () => {
    expect(() =>
      mapFlowSeries(
        flowSeries(["2026-11-01T00:00:00-04:00"], { opens: [1.5] }),
        window,
        "America/New_York",
      ),
    ).toThrow(PermanentError);
  });
});

describe("mapCampaignValues", () => {
  it("sums a campaign's messages per channel, keeping the value exact", () => {
    const result = (message: string, channel: string, value: number) => ({
      groupings: { campaign_id: "C1", campaign_message_id: message, send_channel: channel },
      statistics: { recipients: 10, conversion_value: value },
    });
    const rows = mapCampaignValues({
      data: {
        attributes: {
          results: [result("a", "email", 0.1), result("b", "email", 0.2), result("c", "sms", 3)],
        },
      },
    });
    expect(rows.map((r) => [r.sendChannel, r.recipients, r.conversionValue])).toEqual([
      ["email", 20, "0.3"],
      ["sms", 10, "3"],
    ]);
  });
});

describe("channelOf", () => {
  it("lowercases and keeps the warehouse's spelling", () => {
    expect(channelOf("EMAIL")).toBe("email");
    expect(channelOf("push-notification")).toBe("mobile_push");
    expect(channelOf("mobile_push")).toBe("mobile_push");
    expect(() => channelOf(undefined)).toThrow(PermanentError);
  });
});

describe("decimals", () => {
  it.each([
    [8123.45, "8123.45"],
    [2010, "2010"],
    [1e-7, "0.0000001"],
  ])("reads %s as %s", (n, s) => {
    expect(numberToDecimal(n)).toBe(s);
  });

  it("adds exactly", () => {
    expect(addDecimal("1450.1", "1299.9")).toBe("2750");
    expect(addDecimal("0.1", "0.2")).toBe("0.3");
  });
});

describe("classifyKlaviyoError", () => {
  const now = new Date("2026-12-07T12:00:00.000Z");
  const body = JSON.stringify({
    errors: [
      {
        id: "e1",
        status: 401,
        code: "not_authenticated",
        title: "Authentication credentials were not provided.",
        detail: "Missing or invalid private key.",
        source: { pointer: "/data/" },
      },
    ],
  });

  it("needs a new key for a bad key or a missing scope", () => {
    expect(classifyKlaviyoError(401, body, "x")).toBeInstanceOf(ReauthRequiredError);
    expect(classifyKlaviyoError(403, "", "x")).toBeInstanceOf(ReauthRequiredError);
    expect(classifyKlaviyoError(401, body, "x").message).toContain(
      "Missing or invalid private key",
    );
  });

  it("waits out a short throttle and stops for a daily allowance", () => {
    expect(classifyKlaviyoError(429, "", "x", "19", now)).toMatchObject({ retryAfterSeconds: 19 });
    expect(classifyKlaviyoError(429, "", "x", null, now)).toBeInstanceOf(RateLimitedError);
    const daily = classifyKlaviyoError(429, "", "x", "3600", now);
    expect(daily).toBeInstanceOf(QuotaExhaustedError);
    expect(daily).toMatchObject({ scope: "account", resetsAt: "2026-12-07T13:00:00.000Z" });
  });

  it("retries a server error and gives up on a bad request", () => {
    expect(classifyKlaviyoError(503, "", "x")).toBeInstanceOf(TransientError);
    expect(classifyKlaviyoError(400, "", "x")).toBeInstanceOf(PermanentError);
  });
});
