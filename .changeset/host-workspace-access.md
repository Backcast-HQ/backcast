---
"@backcast/plugin-api": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/db": minor
---

An optional `workspaceAccess` host service lets a hosted deployment make a workspace read only. Its pages and the read API keep working, changes are refused with the host's message, a banner shows it, and scheduled syncs pause. Members can still leave. `GET /api/auth/get-session` is now a documented contract for a host's own pages. A self-hosted install with no plugins works as before.
