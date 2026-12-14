---
"@backcast/worker": minor
"@backcast/core": patch
"@backcast/db": patch
"@backcast/plugin-api": patch
"@backcast/web": patch
---

A plugin can start a session as a member (`sessions.operateAs`) from the worker as well as the web app. The link's host comes from the install's settings (`BACKCAST_BASE_URL` and `BACKCAST_WORKSPACE_DOMAIN`), built by `@backcast/core/hosts`, and both processes start a session through one `beginOperateAs`, with the same checks: https except on localhost, the host's `onOperateAs` before the link is returned, and the TTL.
