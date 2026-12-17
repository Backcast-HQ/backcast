---
"@backcast/db": minor
"@backcast/core": minor
"@backcast/worker": patch
---

Storage for the assistant's drafts (ADR 0037): migration 0094 adds `ai_drafts`, where a draft is its person's alone until they accept it, and the daily sweep expires open drafts after 14 days and deletes expired and discarded ones 30 days later. Nothing makes drafts yet.

Upgrade: none. The migration runs on start.
