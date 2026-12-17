---
"@backcast/connectors-sdk": minor
"@backcast/warehouse": minor
"@backcast/worker": patch
---

The second step of restating a record stream against its live ids (ADR 0041): the SDK's `Destination` gains `beginLiveIds`, `stageLiveIds`, `reconcileLiveIds` and `abandonLiveIds`. The warehouse stages a listing in `raw.live_ids` a batch at a time, then compares it with the groups raw and the stream's wh table hold, deleting the missing ones from both in one transaction or holding the pass. A group landed after the listing started is never deleted. The worker's destination and the SDK's `MemoryDestination` implement them too. Nothing lists yet.

Upgrade: none.
