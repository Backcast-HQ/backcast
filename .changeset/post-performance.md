---
"@backcast/db": minor
---

A new warehouse table, `wh.social_post_snapshot` (migration 0107, ADR 0052), holds each organic
post's lifetime counters as read on a day, with its age then, so posts can be compared at the same
age.

Upgrade: none.
