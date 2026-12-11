---
"@backcast/ai": minor
"@backcast/web": minor
---

The assistant is a launcher on every brand page instead of a page of its own: a button at the bottom right opens the chat over the page, as a floating panel on wider screens and full screen on a phone, and it keeps the conversation as you move between the brand's pages. Each question carries the page it's asked from, so the assistant uses the Overview's range, the monthly report's month or a saved report's name when a question names no period. The brand menu loses **Assistant**; its old address opens the launcher on the brand's Overview. `systemPrompt` takes an optional page (`PromptPage`), and `PROMPT_VERSION` is `2026-12-2`.
