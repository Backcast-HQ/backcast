// The AI assistant's provider layer (ADR 0024): which providers a workspace can pick, the model
// for its settings, a guarded fetch for provider calls, safe error messages, and the connection
// test. The assistant itself (tools, prompt, number checker) builds on these.
export {
  addressPolicy,
  aiFetch,
  isMetadataAddress,
  privateUrlsAllowed,
  RefusedUrlError,
  refuseBaseUrl,
  resetPools,
  type FetchFunction,
} from "./egress.ts";
export { describeProviderError, type ProviderFailure } from "./errors.ts";
export {
  LOCAL_PRESETS,
  PROVIDER_COPY,
  PROVIDERS,
  type Provider,
  type ProviderCopy,
} from "./catalog.ts";
export { languageModel, type ModelSettings } from "./providers.ts";
export { testConnection, TEST_TIMEOUT_MS, type ConnectionTest } from "./test-connection.ts";
export type { LanguageModel } from "ai";
