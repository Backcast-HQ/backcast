---
"@backcast/plugin-api": minor
"@backcast/ai": minor
"@backcast/db": minor
"@backcast/report-run": minor
"@backcast/semantic": patch
"@backcast/web": patch
"@backcast/worker": minor
"@backcast/docs": patch
---

Plugins can ask for a written summary of a published report (`core.ai.summarize`), with the workspace's own model and limits. It's always a draft: every number is checked against a fresh run of the report, and those that don't trace come back named for whoever approves it. Run `backcast migrate` (0124). The worker calls the model too, so set `BACKCAST_AI_EGRESS_ALLOW` there as on the web app (Compose and the quick start already do); it won't start on an entry it can't read.
