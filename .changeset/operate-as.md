---
"@backcast/plugin-api": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/db": minor
"@backcast/core": patch
---

Operate as (ADR 0030): a plugin can start a time-limited session as a workspace member, so a host's support staff, or an admin helping a colleague, sees exactly what that member sees.

- Plugins get `core.sessions`, with `operateAs`, `endOperateAs` and `current`. It's optional on `CoreServices`, so code that builds one still compiles. A new optional host service, `onOperateAs`, hears when each session starts and ends.
- A session opens from a one-use link that works for 2 minutes, lasts at most 30 minutes, never renews, needs https (except on localhost), and leaves the member's own sign-in alone. Migration 0059 stores sessions, keeping only hashes of the link's and the session cookie's tokens.
- A session is read only unless the plugin asks for `write`, and even then the server allows only a listed set of changes to a brand's setup and reports. It refuses changes to members and roles, API keys, connection credentials, sharing and billing, adding brands, backfills, deletes, and the member's own settings.
- Every page shows a banner that can't be closed, with **End session**, and hides the host's own links. Logs scrub a link's token from its path.
