---
"@backcast/core": minor
"@backcast/ai": patch
"@backcast/docs": patch
"@backcast/web": minor
---

The assistant and MCP keys that can draft can draft targets (ADR 0037). `draft_target` proposes a target on one of the brand's engagements, for an owner or admin to open on the engagement's page and accept or discard. It's checked by Add target's own save in a savepoint that's rolled back, it's internal unless it asks for shared (and a shared one still waits for the person to confirm), and its summary is checked for numbers. The chat's card reads **AI draft · target** and opens the engagement's targets; MCP answers with the same address. The prompt's version is `2026-12-16.3`.

Upgrade: none. MCP keys made with **Can draft** get the tool at once.
