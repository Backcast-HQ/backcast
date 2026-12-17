---
"@backcast/connectors-sdk": minor
"@backcast/connector-hubspot": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

HubSpot deals deleted permanently, or while syncing was off, now leave Backcast (ADR 0041). Once a week, after a clean sync, the worker lists every deal HubSpot still has and removes the ones it no longer has from raw and wh. A pass that would remove more than a tenth of the deals (and more than 10) removes none. It's logged, and the reason is kept on the stream's sync state. The SDK adds `runLiveIds`, which stages the listing in batches of 5,000 and removes nothing when the listing fails or stops.

Upgrade: none.
