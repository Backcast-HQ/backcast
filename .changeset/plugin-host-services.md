---
"@backcast/plugin-api": minor
"@backcast/plugins": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/db": minor
"@backcast/docs": minor
---

Plugins can now register with the core. `@backcast/plugin-api` exports `definePlugin` and the first host services, both optional: a master keyring in place of `BACKCAST_MASTER_KEY`, and a sign-up policy in place of "first person, then invited". The web app and the worker read their plugins from the new `@backcast/plugins` package, which is empty in the core, and refuse to start if two plugins set the same service. A self-hosted install has no plugins and behaves as before.
