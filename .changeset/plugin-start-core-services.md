---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/web": minor
"@backcast/worker": minor
---

A plugin's `start(core)` runs when the web app and each worker start, with `core.reports` bound to that plugin: it lists the reports made from its templates and proposes their new versions, one workspace at a time.
