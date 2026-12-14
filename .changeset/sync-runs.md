---
"@backcast/db": minor
"@backcast/worker": minor
"@backcast/web": minor
---

The worker records each run of a connection's sync job in a new `sync_runs` table (migration 0074): when it started, and whether it succeeded or failed and when. A host plugin reads each workspace's sync backlog and sync minutes with `syncJobs(tx, { workspaceId?, since })` from `@backcast/db`, as `backcast_system`, without reading pg-boss's tables. It's a stable contract like `lastActive`, and it includes the jobs still queued. Runs are kept 35 days after they end, and the daily sweep deletes them after that.
