---
"@backcast/worker": minor
"@backcast/db": minor
---

The daily catalog read of picked fields (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`. Once a day, before a connection's picks are read, the sync asks the connector's catalog which picked fields the platform still has: a pick with a field gone is marked missing, one that's back resumes backfilling, and each dimension pick's family metrics are written again from the connector. A failed read fails nothing.
