import { describe, expect, it } from "vitest";
import {
  AccessDeniedError,
  assertUsageReport,
  MAX_ATTEMPTS,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  retryDecision,
  TransientError,
} from "../src/index.ts";

const noJitter = () => 1;

describe("retryDecision", () => {
  it("never retries reauth or permanent errors", () => {
    expect(retryDecision(new ReauthRequiredError("expired"), 1)).toEqual({
      retry: false,
      delayMs: 0,
      status: "reauth_required",
    });
    expect(retryDecision(new PermanentError("account deleted"), 1)).toMatchObject({
      retry: false,
      status: "failing",
    });
  });

  it("never retries an exhausted quota, and passes on when it resets", () => {
    expect(
      retryDecision(new QuotaExhaustedError("daily tokens used", "2026-12-08T08:00:00Z"), 1),
    ).toEqual({
      retry: false,
      delayMs: 0,
      status: "quota_exhausted",
      notBefore: "2026-12-08T08:00:00Z",
    });
    expect(retryDecision(new QuotaExhaustedError("units used"), 1)).toEqual({
      retry: false,
      delayMs: 0,
      status: "quota_exhausted",
    });
  });

  it("drops a reset time that isn't an ISO instant", () => {
    for (const bad of ["3600", "tomorrow", "2026-12-08"]) {
      expect(retryDecision(new QuotaExhaustedError("x", bad), 1)).not.toHaveProperty("notBefore");
    }
  });
});

describe("assertUsageReport", () => {
  it("accepts 0 to 100 and an ISO reset time", () => {
    expect(() =>
      assertUsageReport({ scope: "app", usedPercent: 85, resetsAt: "2026-12-08T08:00:00Z" }),
    ).not.toThrow();
  });

  it("rejects NaN, out-of-range percents and unparseable reset times", () => {
    expect(() => assertUsageReport({ scope: "app", usedPercent: Number.NaN })).toThrow();
    expect(() => assertUsageReport({ scope: "app", usedPercent: 120 })).toThrow();
    expect(() => assertUsageReport({ scope: "app", usedPercent: 10, resetsAt: "3600" })).toThrow(
      /ISO instant/,
    );
  });

  it("backs off exponentially for transient and unknown errors", () => {
    const delays = [1, 2, 3, 4].map(
      (a) => retryDecision(new TransientError("503"), a, noJitter).delayMs,
    );
    expect(delays).toEqual([2000, 4000, 8000, 16000]);
    expect(retryDecision(new Error("socket hang up"), 1, noJitter)).toMatchObject({ retry: true });
  });

  it("honours Retry-After, capped at five minutes", () => {
    expect(retryDecision(new RateLimitedError("429", 30), 1).delayMs).toBe(30_000);
    expect(retryDecision(new RateLimitedError("429", 3600), 1).delayMs).toBe(300_000);
  });

  it("gives up after the last attempt", () => {
    expect(retryDecision(new TransientError("503"), MAX_ATTEMPTS)).toMatchObject({ retry: false });
  });

  it("applies jitter within the backoff ceiling", () => {
    expect(retryDecision(new TransientError("x"), 3, () => 0.25).delayMs).toBe(2000);
  });
});

describe("login errors (ADR 0010)", () => {
  it("doesn't retry a login that can't reach the account", () => {
    expect(retryDecision(new AccessDeniedError("no access to customer 123"), 1)).toEqual({
      retry: false,
      delayMs: 0,
      status: "failing",
    });
  });

  it("keeps access denied apart from reauth, so one account can't stop a shared login", () => {
    const denied = new AccessDeniedError("x");
    expect(denied).not.toBeInstanceOf(ReauthRequiredError);
    expect(retryDecision(denied, 1).status).not.toBe("reauth_required");
  });

  it("says whose quota ran out, the account's unless the connector says the login's", () => {
    expect(new QuotaExhaustedError("units used").scope).toBe("account");
    const login = new QuotaExhaustedError("user token limit", "2026-12-08T08:00:00Z", "login");
    expect(login.scope).toBe("login");
    expect(retryDecision(login, 1)).toMatchObject({ retry: false, status: "quota_exhausted" });
  });
});
