// The providers a workspace can pick (ADR 0024), all through the Vercel AI SDK. Ollama and LM Studio
// are presets of the OpenAI-compatible provider, so local models need no community package.
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { Secret } from "@backcast/core";
import type { LanguageModel } from "ai";
import type { Provider } from "./catalog.ts";
import type { FetchFunction } from "./egress.ts";

export interface ModelSettings {
  provider: Provider;
  model: string;
  baseUrl: string | null;
}

/**
 * The model for these settings, calling the provider through `fetch` (aiFetch, which guards where
 * it goes). The key is revealed only here, into the provider's client.
 */
export function languageModel(
  settings: ModelSettings,
  key: Secret | null,
  fetch: FetchFunction,
): LanguageModel {
  const apiKey = key?.reveal();
  const baseURL = settings.baseUrl ?? undefined;
  const common = { fetch, ...(baseURL ? { baseURL } : {}) };
  switch (settings.provider) {
    case "anthropic":
      return createAnthropic({ ...common, apiKey: apiKey ?? "" })(settings.model);
    case "openai":
      return createOpenAI({ ...common, apiKey: apiKey ?? "" })(settings.model);
    case "google":
      return createGoogleGenerativeAI({ ...common, apiKey: apiKey ?? "" })(settings.model);
    case "openai_compatible":
      return createOpenAICompatible({
        name: "openai_compatible",
        fetch,
        baseURL: settings.baseUrl ?? "",
        includeUsage: true,
        ...(apiKey ? { apiKey } : {}),
      }).chatModel(settings.model);
  }
}
