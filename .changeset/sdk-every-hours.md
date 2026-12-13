---
"@backcast/connectors-sdk": minor
---

A stream can set `everyHours` to run incrementally at most that often instead of on every sync, for detail that needn't refresh hourly (ADR 0035). Backfill chunks still run when due.
