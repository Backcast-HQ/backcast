import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { createLogger, redact, redactText, Secret } from "../src/index.ts";

describe("Secret", () => {
  const s = new Secret("tok_live_abc123");

  it("never prints its value", () => {
    expect(String(s)).toBe("[redacted]");
    expect(`${s}`).toBe("[redacted]");
    expect(JSON.stringify({ s })).toBe('{"s":"[redacted]"}');
    expect(inspect({ s })).not.toContain("abc123");
  });

  it("gives the value to the caller that asks for it", () => {
    expect(s.reveal()).toBe("tok_live_abc123");
  });
});

describe("redactText", () => {
  it.each([
    ["Authorization: Bearer ya29.a0AfH6SMBx-long-token", "Authorization: Bearer [redacted]"],
    [
      "postgres://backcast_app:hunter2hunter2@db:5432/backcast",
      "postgres://backcast_app:[redacted]@db:5432/backcast",
    ],
    [
      "GET /v1/me?fields=id&access_token=EAAB1234567&x=1",
      "GET /v1/me?fields=id&access_token=[redacted]&x=1",
    ],
    ["https://api.example.com/?api_key=sk-12345", "https://api.example.com/?api_key=[redacted]"],
  ])("scrubs %s", (input, expected) => {
    expect(redactText(input)).toBe(expected);
  });

  it("scrubs a share link's token from its page's path, keeping the rest", () => {
    const token = `abcdefgh12345678_${"A1_-".repeat(10)}xyz`;
    expect(redactText(`GET https://app.example.com/r/${token}?month=2026-10`)).toBe(
      "GET https://app.example.com/r/[redacted]?month=2026-10",
    );
    for (const path of ["/unsubscribe/", "/api/unsubscribe/"]) {
      expect(redactText(`POST ${path}${token}`)).toBe(`POST ${path}[redacted]`);
    }
    expect(redactText("/reports/2026 and /r/short")).toBe("/reports/2026 and /r/short");
  });

  it("scrubs a session-as-a-member link's token from its path", () => {
    const token = "A1_-".repeat(10) + "xyz";
    expect(redactText(`POST https://acme.example.com/operate-as/${token}/start`)).toBe(
      "POST https://acme.example.com/operate-as/[redacted]/start",
    );
    expect(redactText("/operate-as/ended and /operate-as/invalid")).toBe(
      "/operate-as/ended and /operate-as/invalid",
    );
  });

  it("scrubs an invitation's token from its link's path", () => {
    const token = "A1_-".repeat(10) + "xyz";
    expect(redactText(`GET https://app.example.com/invite/${token}`)).toBe(
      "GET https://app.example.com/invite/[redacted]",
    );
    expect(redactText("/invite/expired")).toBe("/invite/expired");
  });

  it("leaves ordinary text alone", () => {
    const text = "synced 1,204 rows for google-ads/ad_performance_daily in 3.2s";
    expect(redactText(text)).toBe(text);
  });
});

describe("redact", () => {
  it("masks sensitive keys at any depth, and Secrets anywhere", () => {
    const out = redact({
      stream: "orders",
      sessions: 120,
      config: { accessToken: "a", refresh_token: "b", clientSecret: "c", apiKey: "d", key: "x" },
      headers: [{ Authorization: "Bearer zzz" }, { "X-Api-Key": "k" }],
      credentials: { anything: "here" },
      held: new Secret("s"),
    });
    expect(out).toEqual({
      stream: "orders",
      sessions: 120,
      config: {
        accessToken: "[redacted]",
        refresh_token: "[redacted]",
        clientSecret: "[redacted]",
        apiKey: "[redacted]",
        key: "x",
      },
      headers: [{ Authorization: "[redacted]" }, { "X-Api-Key": "[redacted]" }],
      credentials: "[redacted]",
      held: "[redacted]",
    });
  });

  it("scrubs errors and their causes", () => {
    const cause = new Error("connect to postgres://u:pw123456@h/db failed");
    const error = new Error("request failed with Bearer abcdefghijkl", { cause });
    const out = redact(error) as { message: string; stack: string; cause: { message: string } };
    expect(out.message).toBe("request failed with Bearer [redacted]");
    expect(out.stack).not.toContain("abcdefghijkl");
    expect(out.cause.message).toBe("connect to postgres://u:[redacted]@h/db failed");
  });

  it("survives cycles and deep nesting", () => {
    const a: Record<string, unknown> = { name: "a" };
    a.self = a;
    expect(redact(a)).toEqual({ name: "a", self: "[circular]" });
    let deep: unknown = "bottom";
    for (let i = 0; i < 20; i++) deep = { next: deep };
    expect(JSON.stringify(redact(deep))).toContain("[truncated]");
  });

  it("does not change the input", () => {
    const input = { token: "t", nested: { password: "p" } };
    redact(input);
    expect(input).toEqual({ token: "t", nested: { password: "p" } });
  });
});

describe("createLogger", () => {
  function capture(level?: "debug" | "info" | "warn" | "error") {
    const lines: Record<string, unknown>[] = [];
    const logger = createLogger({
      ...(level ? { level } : {}),
      write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
      now: () => new Date("2026-01-02T03:04:05Z"),
    });
    return { lines, logger };
  }

  it("writes JSON lines with credentials scrubbed from message and fields", () => {
    const { lines, logger } = capture();
    logger
      .child({ workspaceId: "w1" })
      .error("token refresh failed: Bearer abcdefghijkl", { credentials: { refreshToken: "r" } });
    expect(lines).toEqual([
      {
        time: "2026-01-02T03:04:05.000Z",
        level: "error",
        msg: "token refresh failed: Bearer [redacted]",
        workspaceId: "w1",
        credentials: "[redacted]",
      },
    ]);
  });

  it("drops entries below the level", () => {
    const { lines, logger } = capture("warn");
    logger.info("quiet");
    logger.warn("loud");
    expect(lines.map((l) => l.msg)).toEqual(["loud"]);
  });
});
