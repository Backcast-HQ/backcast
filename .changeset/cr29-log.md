---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/web": patch
"@backcast/worker": patch
"@backcast/docs": patch
---

A host can turn on an audit log per workspace (CR-29, ADR 0061). The new `auditLog` host service says
which workspaces keep one, `core.audit.list` reads it a page at a time and `core.audit.prune` deletes
what's older than the host keeps. `@backcast/db` exports the same read as `listAuditEvents(tx,
filter)`, and `AUDIT_ACTIONS`, the list of actions. Migration 0119 adds `audit_events`, which the app
can add to and read, never change or delete. With no plugin, nothing is recorded.
