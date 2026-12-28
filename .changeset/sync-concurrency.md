---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/web": patch
"@backcast/worker": patch
"@backcast/docs": patch
---

A host can say how many syncs a workspace may run at once. The new optional `syncConcurrency` host
service answers a whole number from 1 to 10, for scheduled syncs and for the syncs and backfills
people start. The number is cut to three for each running worker, so one workspace leaves a slot for
others. With no plugin, or when the service fails, it's two, as before.
