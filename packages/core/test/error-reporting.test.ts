import { describe, expect, it } from "vitest";
import { errorReportingOptions, scrubErrorEvent, Secret } from "../src/index.ts";

describe("errorReportingOptions", () => {
  it("is off unless SENTRY_DSN is set", () => {
    expect(errorReportingOptions({})).toBeUndefined();
    expect(errorReportingOptions({ SENTRY_DSN: "  " })).toBeUndefined();
  });

  it("sends errors only, with no personal data, through the scrubber", () => {
    const options = errorReportingOptions({
      SENTRY_DSN: "https://public@errors.example.com/1",
      SENTRY_ENVIRONMENT: "staging",
      BACKCAST_VERSION: "0.3.0",
    });
    expect(options).toMatchObject({
      dsn: "https://public@errors.example.com/1",
      environment: "staging",
      release: "backcast@0.3.0",
      sendDefaultPii: false,
      tracesSampleRate: 0,
    });
    expect(options?.beforeSend).toBe(scrubErrorEvent);
    expect(errorReportingOptions({ SENTRY_DSN: "x" })?.environment).toBe("production");
  });

  it("scrubs breadcrumbs", () => {
    const options = errorReportingOptions({ SENTRY_DSN: "x" });
    const crumb = options?.beforeBreadcrumb({
      category: "http",
      data: { url: "https://graph.example.com/me?access_token=EAAB123", authorization: "Basic x" },
    });
    expect(crumb).toEqual({
      category: "http",
      data: {
        url: "https://graph.example.com/me?access_token=[redacted]",
        authorization: "[redacted]",
      },
    });
  });
});

describe("scrubErrorEvent", () => {
  // The shape of a Sentry event from a failed request, trimmed.
  const event = {
    event_id: "abc",
    level: "error",
    message: "sync failed for postgres://app:pw12345678@db/backcast",
    exception: {
      values: [
        {
          type: "Error",
          value: "401 from API: Bearer ya29.a0AfH6SMBxlong",
          stacktrace: { frames: [{ filename: "runner.ts", lineno: 10, vars: { apiKey: "sk-1" } }] },
        },
      ],
    },
    request: {
      method: "POST",
      url: "https://app.example.com/api/oauth/callback?code=4%2F0Ab_xyz&state=s1&client_secret=shh",
      headers: { Authorization: "Bearer abcdefghijkl", Cookie: "session=1", "User-Agent": "x" },
      cookies: { session: "1" },
      data: { password: "p", name: "Store" },
    },
    user: { id: "u1", email: "someone@example.com", ip_address: "1.2.3.4" },
    extra: { credentials: { refreshToken: "r" }, held: new Secret("s"), rows: 12 },
    breadcrumbs: [{ message: "GET /me?access_token=EAAB123", data: { token: "t" } }],
  };

  it("leaves no credential or personal data in the event", () => {
    const out = JSON.stringify(scrubErrorEvent(event));
    for (const leak of [
      "pw12345678",
      "ya29.a0AfH6SMBxlong",
      "sk-1",
      "shh",
      "4%2F0Ab_xyz",
      "abcdefghijkl",
      "session=1",
      "someone@example.com",
      "1.2.3.4",
      '"r"',
      "EAAB123",
    ]) {
      expect(out, leak).not.toContain(leak);
    }
  });

  it("keeps what's needed to debug", () => {
    const out = scrubErrorEvent(event);
    expect(out.exception.values[0]?.stacktrace.frames[0]).toMatchObject({
      filename: "runner.ts",
      lineno: 10,
    });
    expect(out.request).toMatchObject({
      method: "POST",
      headers: { "User-Agent": "x" },
      data: { name: "Store" },
    });
    expect(out.user).toEqual({ id: "u1" });
    expect(out.request.url).toContain("state=s1");
    expect(out.extra.rows).toBe(12);
  });

  it("does not change the event it was given", () => {
    scrubErrorEvent(event);
    expect(event.user.email).toBe("someone@example.com");
  });
});
