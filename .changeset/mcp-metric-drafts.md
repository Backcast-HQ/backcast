---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/docs": patch
---

MCP clients can draft custom metrics (ADR 0037). Turning MCP on offers **Can draft**: a key made with it adds `draft_custom_metric`, which drafts for the owner or admin who made the key, answers with the draft's address on the Fields page, and flags every number in its text. Nothing changes until that person accepts the draft. Every key also gets `list_metric_templates`. Migration 0095 adds `api_keys.can_draft`, off for every key.

Upgrade: none. Existing MCP keys can't draft; to let an assistant draft, turn MCP off and on again with **Can draft** ticked.
