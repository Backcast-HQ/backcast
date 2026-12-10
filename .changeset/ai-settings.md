---
"@backcast/ai": minor
"@backcast/db": minor
"@backcast/web": minor
"@backcast/ui": patch
"@backcast/connector-csv": patch
---

AI provider settings for the assistant (ADR 0024), in preview behind `BACKCAST_AI=on`. Owners and admins pick a provider (Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint, with Ollama and LM Studio presets), a model, an optional base URL and monthly token limit, and the workspace's own API key, then test the connection. The key is sealed with the workspace's key, bound to its provider and base URL, never shown again or logged; changing the provider or base URL needs the key again. Base URLs may reach your own network unless `BACKCAST_AI_PRIVATE_URLS=off`, and never a cloud metadata address. Migration 0040 adds the settings, conversation and usage tables. See "Set up the AI assistant" in the docs.
