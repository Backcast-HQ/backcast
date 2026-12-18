---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

A plugin can refuse a session that can make changes just before it starts, with the new `allowOperateAsWrite` host service (cloud request CR-23). The core asks it after recording the session, so a plugin that ends running sessions when an owner turns changes off can't miss one.
