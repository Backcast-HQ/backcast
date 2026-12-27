// The AI settings (ADR 0024): behind their flag, for owners and admins, the form's rules, and the
// connection test, which keeps a saved key only for the same provider and base URL and never puts
// the key, or a provider's text that repeats it, on the page or in the log.
import { aiEgressPolicy, PRIVATE_REFUSAL, refuseBaseUrl } from "@backcast/ai";
import { Secret } from "@backcast/core";
import type { AiSettings } from "@backcast/db";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { AiSettingsForm, canManageAi, normalBaseUrl } from "../lib/ai-forms.ts";
import { baseUrlProblem, KEY_AGAIN, keyModeFor, runConnectionTest } from "../lib/ai-settings.ts";
import { settingsNav } from "../lib/workspace-nav.ts";

vi.mock("server-only", () => ({}));

const KEY = "sk-not-a-real-key-0123456789abcdef";
const SAVED_KEY = "sk-saved-not-real-fedcba9876543210";

const form = (over: Partial<AiSettingsForm> = {}): AiSettingsForm => ({
  slug: "acme",
  provider: "anthropic",
  model: "a-model",
  ...over,
});

const saved = (over: Partial<AiSettings> = {}): AiSettings => ({
  provider: "anthropic",
  model: "a-model",
  baseUrl: null,
  hasKey: true,
  monthlyTokenLimit: null,
  updatedBy: null,
  updatedAt: new Date(0),
  ...over,
});

const usage = {
  inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 3, text: 3, reasoning: undefined },
};

/** A model that calls the test's tool, and records which key it was made with. */
function calling(keys: (string | null)[]) {
  return (key: Secret | null) => {
    keys.push(key?.reveal() ?? null);
    return new MockLanguageModelV4({
      doGenerate: async () =>
        ({
          content: [
            { type: "tool-call", toolCallId: "1", toolName: "report", input: '{"ok":true}' },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        }) as never,
    });
  };
}

describe("the menu and who may change the settings", () => {
  it("lists the AI page among the settings", () => {
    expect(settingsNav("acme").map((i) => i.label)).toContain("AI");
  });

  it("lets owners and admins change them, not members", () => {
    expect(canManageAi("owner")).toBe(true);
    expect(canManageAi("admin")).toBe(true);
    expect(canManageAi("member")).toBe(false);
  });
});

describe("AiSettingsForm", () => {
  const parse = (fields: Record<string, string>) =>
    AiSettingsForm.safeParse({ slug: "acme", provider: "anthropic", model: "m", ...fields });

  it("treats blank optional fields as not given", () => {
    const parsed = parse({ baseUrl: " ", key: "", monthlyTokenLimit: "" });
    expect(parsed.success && parsed.data).toEqual({
      slug: "acme",
      provider: "anthropic",
      model: "m",
    });
  });

  it("needs a base URL for an OpenAI-compatible endpoint, and an http one", () => {
    expect(parse({ provider: "openai_compatible" }).error?.issues[0]?.path).toEqual(["baseUrl"]);
    expect(
      parse({ provider: "openai_compatible", baseUrl: "http://localhost:11434/v1" }).success,
    ).toBe(true);
    expect(parse({ baseUrl: "file:///etc/passwd" }).error?.issues[0]?.path).toEqual(["baseUrl"]);
  });

  it("takes a whole, positive token limit", () => {
    expect(parse({ monthlyTokenLimit: "1000000" }).data?.monthlyTokenLimit).toBe(1_000_000);
    for (const bad of ["0", "-5", "1.5", "lots"]) {
      expect(parse({ monthlyTokenLimit: bad }).success, bad).toBe(false);
    }
  });

  it("refuses an unknown provider and an empty model", () => {
    expect(parse({ provider: "other" }).success).toBe(false);
    expect(parse({ model: "  " }).success).toBe(false);
  });

  it("compares base URLs without their trailing slash", () => {
    expect(normalBaseUrl("http://localhost:11434/v1/")).toBe("http://localhost:11434/v1");
    expect(normalBaseUrl(undefined)).toBeNull();
  });
});

describe("baseUrlProblem", () => {
  const policy = (list: string) => (url: string) =>
    refuseBaseUrl(url, aiEgressPolicy({ BACKCAST_AI_EGRESS_ALLOW: list }));

  it("refuses a private base URL the operator hasn't listed, on the base URL's field", () => {
    const problem = baseUrlProblem({ baseUrl: "http://localhost:11434/v1" }, policy(""));
    expect(problem).toEqual({ error: PRIVATE_REFUSAL, field: "baseUrl" });
    expect(problem?.error).toMatch(/BACKCAST_AI_EGRESS_ALLOW/);
    expect(
      baseUrlProblem({ baseUrl: "http://10.0.0.5:8080/v1" }, policy("10.0.0.5:11434")),
    ).toEqual({ error: PRIVATE_REFUSAL, field: "baseUrl" });
  });

  it("passes a listed local server, a public one, and no base URL", () => {
    expect(
      baseUrlProblem({ baseUrl: "http://localhost:11434/v1" }, policy("localhost:11434")),
    ).toBeNull();
    expect(baseUrlProblem({ baseUrl: "https://api.example.com/v1" }, policy(""))).toBeNull();
    expect(baseUrlProblem({}, policy(""))).toBeNull();
  });
});

describe("runConnectionTest", () => {
  let logs: MockInstance[];
  beforeEach(() => {
    logs = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
  });
  afterEach(() => vi.restoreAllMocks());
  const logged = () => JSON.stringify(logs.flatMap((l) => l.mock.calls));

  it("uses a typed key, and the saved key only for the same provider and base URL", async () => {
    const keys: (string | null)[] = [];
    const openSavedKey = vi.fn(async () => new Secret(SAVED_KEY));
    const deps = { openSavedKey, model: calling(keys) };

    expect(await runConnectionTest(form({ key: KEY }), saved(), deps)).toMatchObject({
      result: { ok: true },
    });
    expect(await runConnectionTest(form(), saved(), deps)).toMatchObject({ result: { ok: true } });
    expect(keys).toEqual([KEY, SAVED_KEY]);
    expect(openSavedKey).toHaveBeenCalledTimes(1);
    // It asks for the key of exactly the settings it checked.
    expect(openSavedKey).toHaveBeenCalledWith({ provider: "anthropic", baseUrl: null });

    // Another base URL, or another provider, with a blank key: the saved key isn't opened.
    for (const changed of [
      form({ baseUrl: "https://gateway.example.com/v1" }),
      form({ provider: "openai" }),
    ]) {
      expect(await runConnectionTest(changed, saved(), deps)).toEqual({
        error: KEY_AGAIN,
        field: "key",
      });
    }
    expect(openSavedKey).toHaveBeenCalledTimes(1);
    expect(await runConnectionTest(form(), null, deps)).toEqual({
      error: "Enter the API key.",
      field: "key",
    });
  });

  it("keeps, replaces or asks for the key on save as the settings allow", () => {
    const same = { provider: "anthropic" as const, baseUrl: null };
    expect(keyModeFor(saved(), same, "sk-new")).toEqual({ set: "sk-new" });
    expect(keyModeFor(saved(), same, undefined)).toBe("keep");
    // A first save with a named provider and no key: none, which saving refuses with "Enter".
    expect(keyModeFor(null, same, undefined)).toBe("none");
    // A saved key can't follow another provider: "keep", which saving refuses with KEY_AGAIN.
    expect(keyModeFor(saved(), { provider: "openai", baseUrl: null }, undefined)).toBe("keep");
    // A keyless endpoint saved before, now a named provider: none, so it asks for the key.
    expect(keyModeFor(saved({ hasKey: false }), { provider: "openai", baseUrl: null }, "")).toBe(
      "none",
    );
    // An OpenAI-compatible endpoint may go on without one.
    const local = { provider: "openai_compatible" as const, baseUrl: "http://localhost:1234/v1" };
    expect(keyModeFor(saved(), local, undefined)).toBe("none");
  });

  it("asks for the key again when the saved settings changed after the check", async () => {
    // openAiKey answers null when the row no longer matches what was checked: never test without.
    const keys: (string | null)[] = [];
    const deps = { openSavedKey: async () => null, model: calling(keys) };
    expect(await runConnectionTest(form(), saved(), deps)).toEqual({
      error: KEY_AGAIN,
      field: "key",
    });
    expect(keys).toEqual([]);
  });

  it("runs an OpenAI-compatible endpoint without a key, never with another endpoint's", async () => {
    const keys: (string | null)[] = [];
    const openSavedKey = vi.fn(async () => new Secret(SAVED_KEY));
    const local = form({ provider: "openai_compatible", baseUrl: "http://localhost:11434/v1" });
    await runConnectionTest(local, saved(), { openSavedKey, model: calling(keys) });
    expect(keys).toEqual([null]);
    expect(openSavedKey).not.toHaveBeenCalled();
  });

  it("shows a safe message when the provider fails, and logs nothing with the key", async () => {
    const failing = () =>
      new MockLanguageModelV4({
        doGenerate: async () => {
          throw new APICallError({
            message: `Incorrect API key provided: ${KEY}`,
            url: "https://api.example.com/v1/messages",
            requestBodyValues: { key: KEY },
            statusCode: 401,
            responseBody: `{"error":{"message":"bad key ${KEY}"}}`,
          });
        },
      });
    const state = await runConnectionTest(form({ key: KEY }), null, {
      openSavedKey: async () => null,
      model: failing,
    });
    expect(state).toEqual({ result: { ok: false, message: "The provider refused the key." } });
    expect(JSON.stringify(state)).not.toContain(KEY);
    expect(logged()).not.toContain(KEY);
  });

  it("goes through the real provider client and fetch, and keeps the key out of what comes back", async () => {
    // A provider that answers 401 and repeats the key, as some do.
    const seen: string[] = [];
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      seen.push(new Headers(init?.headers).get("authorization") ?? "");
      void input;
      return new Response(JSON.stringify({ error: { message: `Incorrect API key ${KEY}` } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    });
    const state = await runConnectionTest(
      form({ provider: "openai_compatible", baseUrl: "https://llm.example.com/v1", key: KEY }),
      null,
      { openSavedKey: async () => null, fetch },
    );
    expect(seen).toEqual([`Bearer ${KEY}`]);
    expect(state).toEqual({ result: { ok: false, message: "The provider refused the key." } });
    expect(JSON.stringify(state)).not.toContain(KEY);
    expect(logged()).not.toContain(KEY);
  });

  it("says when the model answers without calling a tool", async () => {
    const texting = () =>
      new MockLanguageModelV4({
        doGenerate: async () =>
          ({
            content: [{ type: "text", text: "hello" }],
            finishReason: { unified: "stop", raw: undefined },
            usage,
            warnings: [],
          }) as never,
      });
    const state = await runConnectionTest(form({ key: KEY }), null, {
      openSavedKey: async () => null,
      model: texting,
    });
    expect(state.result?.ok).toBe(false);
    expect(state.result?.message).toMatch(/without calling a tool/);
  });
});
