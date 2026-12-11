---
"@backcast/plugin-api": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/db": minor
---

Operate as (ADR 0030): a plugin can ask the core for a time-limited session as a workspace member, so a host's support staff, or an admin helping a colleague, see exactly what that member sees. Plugins get `core.sessions.operateAs` and `core.sessions.endOperateAs`, and a new optional host service, `onOperateAs`, hears when each session starts and ends. The session opens from a one-use link valid for 2 minutes, lasts at most 30 minutes, never renews, and leaves the member's own sign-in alone. It's read only unless the plugin asks for `write`, and even then members and roles, API keys, connection credentials, share links, billing, deletes and the member's own settings are refused on the server. Every page shows a banner that can't be closed, with End session. Nothing in the core starts a session: without a plugin, the feature is off.
