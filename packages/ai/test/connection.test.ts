// The connection test and the messages a failed provider call gets: chosen from the status, never
// the provider's own text, which can carry the key.
import { APICallError, RetryError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import { describeProviderError, RefusedUrlError, testConnection } from "../src/index.ts";

const KEY = "sk-not-a-real-key-1234567890";

const usage = {
  inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 3, text: 3, reasoning: undefined },
};

function answering(content: unknown[]) {
  return new MockLanguageModelV4({
    doGenerate: async () =>
      ({
        content,
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      }) as never,
  });
}

const apiError = (statusCode: number) =>
  new APICallError({
    message: `Incorrect API key provided: ${KEY}`,
    url: "https://api.example.com/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
    responseBody: `{"error":"bad key ${KEY}"}`,
  });

describe("testConnection", () => {
  it("passes when the model calls the tool", async () => {
    const model = answering([
      { type: "tool-call", toolCallId: "1", toolName: "report", input: '{"ok":true}' },
    ]);
    expect(await testConnection(model)).toEqual({ ok: true, tools: true });
  });

  it("says when the model answers without calling the tool", async () => {
    expect(await testConnection(answering([{ type: "text", text: "ok" }]))).toEqual({
      ok: true,
      tools: false,
    });
  });

  it("fails with a safe message, never the provider's text or the key", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw apiError(401);
      },
    });
    const result = await testConnection(model);
    expect(result).toEqual({
      ok: false,
      kind: "key",
      status: 401,
      message: "The provider refused the key.",
    });
    expect(JSON.stringify(result)).not.toContain(KEY);
  });
});

describe("describeProviderError", () => {
  it.each([
    [403, "key"],
    [404, "model"],
    [429, "rate"],
    [500, "provider"],
    [400, "provider"],
  ] as const)("maps HTTP %i to %s", (status, kind) => {
    const described = describeProviderError(apiError(status));
    expect(described).toMatchObject({ kind, status });
    expect(described.message).not.toContain(KEY);
  });

  it("looks through retries and causes", () => {
    const retried = new RetryError({
      message: `failed: ${KEY}`,
      reason: "maxRetriesExceeded",
      errors: [apiError(401)],
    });
    expect(describeProviderError(retried)).toMatchObject({ kind: "key" });
    const network = new TypeError("fetch failed", {
      cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
    });
    expect(describeProviderError(network)).toMatchObject({ kind: "unreachable" });
  });

  it("passes through its own URL refusals, and says nothing specific otherwise", () => {
    expect(
      describeProviderError(new RefusedUrlError("The base URL redirects too many times.")),
    ).toEqual({ kind: "url", message: "The base URL redirects too many times." });
    const unknown = describeProviderError(new Error(`something with ${KEY}`));
    expect(unknown).toEqual({ kind: "unknown", message: "The call to the provider failed." });
  });
});
