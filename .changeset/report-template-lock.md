---
"@backcast/db": minor
"@backcast/reporting": minor
---

Migration 0047: a report can remember the host template it was made from and be locked to it. A locked report takes only name and starting-value changes on every save, publish, discard and restore, and `detachReport` ends that for good. Nothing sets these columns yet.
