// The AI settings' server side (ADR 0024): the connection test, which runs the form's values (and
// the saved key, only while the provider and base URL are unchanged) through the provider without
// saving anything. The key stays a Secret until the provider's client reads it, and no message from
// the provider reaches the page or the log.
import "server-only";
import {
  aiFetch,
  languageModel,
  PROVIDER_COPY,
  refuseBaseUrl,
  testConnection,
  type ConnectionTest,
  type FetchFunction,
  type LanguageModel,
} from "@backcast/ai";
import { Secret } from "@backcast/core";
import { canKeepKey, type AiSettings, type AiSettingsInput } from "@backcast/db";
import { normalBaseUrl, type AiField, type AiSettingsForm } from "./ai-forms.ts";
import type { ActionResult } from "./action-result.ts";

export interface TestState extends ActionResult {
  /** What the test found, to show beside the button. */
  result?: { ok: boolean; message: string };
  field?: AiField;
}

export interface ConnectionTestDeps {
  /** Opens the saved key; called only when the form may use it. */
  /** The saved key, only if it was saved for exactly this provider and base URL. */
  openSavedKey: (expected: {
    provider: AiSettingsForm["provider"];
    baseUrl: string | null;
  }) => Promise<Secret | null>;
  /** For tests: the fetch provider calls go through. Default: aiFetch. */
  fetch?: FetchFunction;
  /** For tests: the model to call, in place of the provider's. */
  model?: (key: Secret | null) => LanguageModel;
  timeoutMs?: number;
}

/**
 * What a save does with the key: a typed key replaces it; a blank one keeps the saved key when it
 * may, and asks for it again when a saved key can't follow a changed provider or base URL; an
 * OpenAI-compatible endpoint, or a first save, goes on with none (saving refuses a named provider
 * without one, asking for the key).
 */
export function keyModeFor(
  saved: AiSettings | null,
  next: { provider: AiSettingsForm["provider"]; baseUrl: string | null },
  key: string | undefined,
): AiSettingsInput["key"] {
  if (key) return { set: key };
  if (canKeepKey(saved, next)) return "keep";
  return saved?.hasKey && next.provider !== "openai_compatible" ? "keep" : "none";
}

/**
 * Why the form's base URL can't be used, as an error on its field, or null: a private address the
 * operator hasn't listed in BACKCAST_AI_EGRESS_ALLOW, a cloud metadata address, a login in the
 * URL. Checked before saving or testing, without a request; the connection test checks again on
 * the address each name resolves to. `refuse` is for tests.
 */
export function baseUrlProblem(
  form: Pick<AiSettingsForm, "baseUrl">,
  refuse: (url: string) => string | null = refuseBaseUrl,
): { error: string; field: AiField } | null {
  const why = form.baseUrl ? refuse(form.baseUrl) : null;
  return why ? { error: why, field: "baseUrl" } : null;
}

export const KEY_AGAIN =
  "Enter the API key again: a saved key is only kept while the provider and base URL stay the same.";

/** What the result of a test says to the person. */
export function describeTest(result: ConnectionTest): { ok: boolean; message: string } {
  if (!result.ok) return { ok: false, message: result.message };
  return result.tools
    ? {
        ok: true,
        message: "Connected. The model answered and called a tool, as the assistant needs.",
      }
    : {
        ok: false,
        message:
          "Connected, but the model answered without calling a tool. The assistant needs a model that can call tools; try another.",
      };
}

/** Runs the connection test for the form's values. */
export async function runConnectionTest(
  form: AiSettingsForm,
  saved: AiSettings | null,
  deps: ConnectionTestDeps,
): Promise<TestState> {
  const settings = {
    provider: form.provider,
    model: form.model,
    baseUrl: normalBaseUrl(form.baseUrl),
  };
  let key: Secret | null = null;
  if (form.key) key = new Secret(form.key);
  else if (canKeepKey(saved, settings)) {
    key = await deps.openSavedKey({ provider: settings.provider, baseUrl: settings.baseUrl });
    // The settings changed since they were checked: say so rather than test without the key.
    if (!key) return { error: KEY_AGAIN, field: "key" };
  } else if (saved?.hasKey && PROVIDER_COPY[form.provider].needsKey) {
    return { error: KEY_AGAIN, field: "key" };
  }
  if (!key && PROVIDER_COPY[form.provider].needsKey) {
    return { error: "Enter the API key.", field: "key" };
  }
  const model = deps.model
    ? deps.model(key)
    : languageModel(settings, key, deps.fetch ?? aiFetch());
  const result = await testConnection(model, deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {});
  return { result: describeTest(result) };
}
