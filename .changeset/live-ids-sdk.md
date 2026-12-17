---
"@backcast/connectors-sdk": minor
"@backcast/db": minor
"@backcast/worker": patch
---

The first step of restating a record stream against its live ids (ADR 0041): a stream with `restateBy` may declare `liveIds` (how often, and an async listing of every group id the platform still has). The SDK adds `liveIdsDue` and `checkLiveIds` (the hold on a pass that would delete too much), and `StreamState` keeps when the last listing finished and started. Migration 0102 adds the staging tables `raw.live_id_listings` and `raw.live_ids` behind RLS, and three columns on `sync_state`. Nothing lists yet.

Upgrade: none. The migration runs on start.
