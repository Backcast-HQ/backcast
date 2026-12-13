// The providers a workspace can pick and what the settings form says about each (ADR 0024). No
// provider code here, so the browser's form can import it (`@backcast/ai/catalog`).

export const PROVIDERS = ["anthropic", "openai", "google", "openai_compatible"] as const;
export type Provider = (typeof PROVIDERS)[number];

export interface ProviderCopy {
  label: string;
  /** Where to get a key, said on the form. */
  keyHelp: string;
  /** A model id to suggest in the field's placeholder. Not a default: the person picks. */
  modelExample: string;
  /** Whether it needs a key, and whether it needs a base URL. */
  needsKey: boolean;
  needsBaseUrl: boolean;
}

export const PROVIDER_COPY: Readonly<Record<Provider, ProviderCopy>> = {
  anthropic: {
    label: "Anthropic",
    keyHelp: "An API key from the Claude Console, under API keys.",
    modelExample: "claude-sonnet-4-5",
    needsKey: true,
    needsBaseUrl: false,
  },
  openai: {
    label: "OpenAI",
    keyHelp: "An API key from the OpenAI platform, under API keys.",
    modelExample: "gpt-5",
    needsKey: true,
    needsBaseUrl: false,
  },
  google: {
    label: "Google Gemini",
    keyHelp: "An API key from Google AI Studio.",
    modelExample: "gemini-2.5-pro",
    needsKey: true,
    needsBaseUrl: false,
  },
  openai_compatible: {
    label: "OpenAI-compatible",
    keyHelp: "Only if the endpoint asks for one. Local models usually don't.",
    modelExample: "llama3.1",
    needsKey: false,
    needsBaseUrl: true,
  },
};

/** Base URLs the form fills in for local model servers, on their default ports. */
export const LOCAL_PRESETS = [
  { id: "ollama", label: "Ollama", baseUrl: "http://localhost:11434/v1" },
  { id: "lmstudio", label: "LM Studio", baseUrl: "http://localhost:1234/v1" },
] as const;
