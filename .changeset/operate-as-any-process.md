---
"@backcast/worker": minor
"@backcast/core": patch
"@backcast/plugin-api": patch
"@backcast/web": patch
---

A plugin can start a session as a member (`sessions.operateAs`) from the worker as well as the web app. The link's host comes from the install's settings (`BACKCAST_BASE_URL` and `BACKCAST_WORKSPACE_DOMAIN`), now built in one place, `@backcast/core/hosts`, that both processes share, with the same checks: https except on localhost, the host's `onOperateAs` before the link is returned, and the TTL.
