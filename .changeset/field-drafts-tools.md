---
"@backcast/web": minor
"@backcast/core": minor
"@backcast/ai": minor
"@backcast/docs": patch
---

The assistant and MCP keys that can draft can draft fields (ADR 0037). `draft_field` drafts a new field of the brand with its key, label, rules and fallback; `draft_field_change` drafts a new label or fallback, rules replaced by their place, or rules added for one of the brand's fields, never removing anything, and a workspace field only as the brand's own copy. Both are for owners and admins, never in a read-only workspace, checked by running the field editor's own save in a savepoint that's rolled back, and their new names and values are checked for numbers like the summary. The chat's card reads **AI draft · field** or **AI draft · field change** and opens on the Fields page, as does MCP's answer. `PROMPT_VERSION` is `2026-12-20`.

Upgrade: none.
