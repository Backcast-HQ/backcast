// The AI assistant's provider layer (ADR 0024): which providers a workspace can pick, the model
// for its settings, a guarded fetch for provider calls, safe error messages, and the connection
// test; and the assistant's turn, its prompt, the compute tool and the number check.
export {
  aiDispatcher,
  aiEgressPolicy,
  aiFetch,
  isMetadataAddress,
  METADATA_REFUSAL,
  PRIVATE_REFUSAL,
  RefusedUrlError,
  refuseBaseUrl,
  resetPools,
  type AiEgressPolicy,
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
export {
  checkNumbers,
  findNumbers,
  type CheckInput,
  type CheckResult,
  type Flag,
  type FlagReason,
  type StatedNumber,
} from "./check.ts";
export {
  compute,
  COMPUTE_OPS,
  ComputeInput,
  type ComputeOp,
  type ComputeOutcome,
} from "./compute.ts";
export {
  previousDay,
  DRAFTS_WORDS,
  PROMPT_VERSION,
  SOURCES_RULES,
  systemPrompt,
  type PromptBrand,
  type PromptPage,
} from "./prompt.ts";
export {
  runTurn,
  TURN_LIMITS,
  type DataTool,
  type ToolAnswer,
  type TurnCall,
  type TurnCheck,
  type TurnLimits,
  type TurnRequest,
  type TurnResult,
  type TurnSoFar,
} from "./turn.ts";
export {
  SUMMARY_PROMPT_VERSION,
  summaryPrompt,
  writeSummary,
  type SummaryRequest,
  type SummaryResult,
} from "./summary.ts";
export type { LanguageModel } from "ai";
