---
"@backcast/web": minor
"@backcast/core": minor
"@backcast/ai": patch
"@backcast/docs": patch
---

The assistant and MCP keys that can draft can draft lookups (ADR 0037). `draft_lookup` proposes names for a lookup's values with no name yet, or a new lookup with its entries, for an owner or admin to open on the Fields page and accept or discard. It's checked by the lookup card's own save in a savepoint that's rolled back, it only adds names, and the names it chose are checked for numbers. The chat's card reads **AI draft · lookup** and opens the lookup's card; MCP answers with the same address. The prompt's version is `2026-12-16.2`.

Upgrade: none. MCP keys made with **Can draft** get the tool at once.
