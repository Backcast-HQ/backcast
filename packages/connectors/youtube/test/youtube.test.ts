import {
  AccessDeniedError,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import {
  addDecimal,
  channelRows,
  classifyGoogleError,
  durationSeconds,
  formatOf,
  minutesString,
  records,
  subtractDecimal,
  UnsupportedQueryError,
} from "../src/index.ts";

const error = (code: number, message: string, reason?: string) =>
  JSON.stringify({
    error: { code, message, ...(reason ? { errors: [{ reason, message }] } : {}) },
  });

describe("YouTube errors", () => {
  it("names each failure for what the runner should do", () => {
    const cases: [number, string, new (...args: never[]) => Error][] = [
      [401, error(401, "Invalid Credentials", "authError"), ReauthRequiredError],
      [403, error(403, "Quota exceeded", "quotaExceeded"), QuotaExhaustedError],
      [403, error(403, "Rate limit exceeded", "rateLimitExceeded"), RateLimitedError],
      [403, error(403, "Insufficient scopes", "insufficientPermissions"), ReauthRequiredError],
      [403, error(403, "Forbidden", "forbidden"), AccessDeniedError],
      [403, error(403, "API not enabled", "accessNotConfigured"), PermanentError],
      [400, error(400, "The query is not supported."), UnsupportedQueryError],
      [400, error(400, "Invalid metric"), PermanentError],
      [503, error(503, "Backend Error"), TransientError],
    ];
    for (const [status, body, kind] of cases) {
      expect(classifyGoogleError(status, body, "YouTube"), body).toBeInstanceOf(kind);
    }
    // A spent daily quota waits for midnight Pacific, not a few seconds.
    const spent = classifyGoogleError(
      403,
      error(403, "Quota exceeded", "quotaExceeded"),
      "YouTube",
      null,
      new Date("2026-12-07T20:00:00Z"),
    );
    expect(spent).toMatchObject({ resetsAt: "2026-12-08T08:00:00.000Z" });
    // A malformed report or value won't read better on a retry.
    const views = { name: "views" };
    expect(() => records({ columnHeaders: [views], rows: [] })).toThrow(PermanentError);
    expect(() =>
      channelRows("UCexampleexampleexample1", [{ day: "2026-12-01", views: -1 }]),
    ).toThrow(PermanentError);
    // Only the unsupported pairing is caught to ask again.
    expect(classifyGoogleError(400, error(400, "Invalid metric"), "YouTube")).not.toBeInstanceOf(
      UnsupportedQueryError,
    );
  });
});

describe("YouTube values", () => {
  it("reads a video's length in seconds", () => {
    expect(durationSeconds("PT12M31S")).toBe(751);
    expect(durationSeconds("PT45S")).toBe(45);
    expect(durationSeconds("PT1H2M")).toBe(3720);
    expect(durationSeconds("P1DT2S")).toBe(86_402);
    expect(durationSeconds("P0D")).toBe(0);
    for (const bad of [undefined, "", "P", "PT", "12:31", "PT1.5S"]) {
      expect(durationSeconds(bad), String(bad)).toBeNull();
    }
  });

  it("names a format only for the content types it knows", () => {
    expect(formatOf("SHORTS")).toBe("short");
    expect(formatOf("LIVE_STREAM")).toBe("live");
    expect(formatOf("VIDEO_ON_DEMAND")).toBe("video");
    expect(formatOf("STORY")).toBeNull();
    expect(formatOf("UNSPECIFIED")).toBeNull();
    expect(formatOf(undefined)).toBeNull();
  });

  it("keeps watch minutes exact", () => {
    expect(minutesString(3998)).toBe("3998");
    expect(minutesString("12.50")).toBe("12.5");
    expect(minutesString("7.0")).toBe("7");
    expect(() => minutesString(-1)).toThrow();
    expect(() => minutesString(null)).toThrow();
    expect(addDecimal("0.1", "0.2")).toBe("0.3");
    expect(subtractDecimal("10", "12.25")).toBe("-2.25");
    expect(subtractDecimal("3998", "3510")).toBe("488");
    expect(subtractDecimal("0.5", "0.5")).toBe("0");
  });
});
