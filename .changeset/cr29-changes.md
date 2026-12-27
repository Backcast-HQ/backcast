---
"@backcast/db": minor
"@backcast/web": patch
"@backcast/worker": patch
"@backcast/docs": patch
---

Where a host turns the audit log on (CR-29, ADR 0061), changes to a workspace are recorded with who
made them, in the same transaction: members, invitations and roles, connections and logins, published
and deleted reports, share links, API keys, brands, and workspace, MCP and AI settings.
