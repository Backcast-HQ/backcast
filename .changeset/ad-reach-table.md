---
"@backcast/db": minor
"@backcast/warehouse": minor
---

The warehouse can hold reach and the impressions behind frequency at the ad platform's own period,
a week or a month, per campaign or for the whole account (migration 0068, ADR 0035). It's the first
period table: a period's reach is never summed with another's. A platform's week and month
streams share the table, each load restating only its own period.
