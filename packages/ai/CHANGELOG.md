# @backcast/ai

## 0.13.0

### Minor Changes

- 6d8300f: The assistant is a launcher on every brand page instead of a page of its own: a button at the bottom right opens the chat over the page, as a floating panel on wider screens and full screen on a phone, and it keeps the conversation as you move between the brand's pages. Each question carries the page it's asked from, so the assistant uses the Overview's range, the efforts' date filter or a saved report's name when a question names no period. The brand menu loses **Assistant**; its old address opens the launcher on the brand's Overview. `systemPrompt` takes an optional page (`PromptPage`), and `PROMPT_VERSION` is `2026-12-2`.

### Patch Changes

- Updated dependencies [19a46a5]
- Updated dependencies [39043f7]
- Updated dependencies [bf88b41]
- Updated dependencies [d57c9a2]
- Updated dependencies [a0f085a]
- Updated dependencies [65aaf1a]
  - @backcast/core@0.13.0
  - @backcast/connector-csv@0.13.0

## 0.12.0

### Patch Changes

- @backcast/connector-csv@0.12.0
  - @backcast/core@0.12.0

## 0.11.0

### Minor Changes

- aa44345: The AI assistant's server side (ADR 0024): a turn runs the eight MCP read tools in process, as the person on one brand, plus an exact `compute` tool; every number in the answer is checked against the turn's queries, run again, and flagged when it doesn't trace; conversations are saved privately per person, with a usage row per answer, a rate of 30 questions in 10 minutes and the workspace's monthly token limit. The MCP read tools now take a reader rather than an API key (no change to what they answer), and the data marking moves to `@backcast/core`. Real-model evals run in a manual or nightly "AI evals" workflow when a key is set, never in PR CI.
- 4449bb9: The AI assistant's chat, on every brand's new Assistant tab (ADR 0024). Ask about the brand's numbers. While it works, the chat lists each tool it reads, then shows the answer once its numbers are checked. Each answer is labelled as an AI draft with the model's name, marks any number that couldn't be checked against the data, and shows which tools ran with what input. Your conversations about the brand are private to you, and you can delete them. The assistant is no longer in preview: the `BACKCAST_AI` setting is gone, and the AI settings are always under Workspace > AI. A server that still sets `BACKCAST_AI` can leave it, since nothing reads it.
- 0e198e6: AI provider settings for the assistant (ADR 0024), under Workspace > AI. Owners and admins pick a provider (Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint, with Ollama and LM Studio presets), a model, an optional base URL and monthly token limit, and the workspace's own API key, then test the connection. The key is sealed with the workspace's key, bound to its provider and base URL, never shown again or logged; changing the provider or base URL needs the key again. Base URLs may reach your own network unless `BACKCAST_AI_PRIVATE_URLS=off`, and never a cloud metadata address. Migration 0040 adds the settings, conversation and usage tables. See "Set up the AI assistant" in the docs.

### Patch Changes

- Updated dependencies [aa44345]
- Updated dependencies [0e198e6]
- Updated dependencies [0605047]
- Updated dependencies [349b9f0]
  - @backcast/core@0.11.0
  - @backcast/connector-csv@0.11.0
