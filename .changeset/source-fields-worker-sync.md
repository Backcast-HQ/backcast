---
"@backcast/core": minor
"@backcast/warehouse": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

The worker syncs picked fields (ADR 0044, Stack A), behind `BACKCAST_SOURCE_FIELDS` (off unless `on`). After a connection's standard streams, each sync reads the fields a team picked on it, for a connector with the `fields` capability, through the SDK's picked sync: each pick's recent days, then its year of history, a pick at a time. Rows land in `raw.records` and `wh.picked_daily` together (`pickedDestination`), one pick's rows replaced without touching another's. A pick is marked live once its history is in, and missing when the platform no longer has its field, keeping its rows. No connector implements `fields` yet; GA4 is next.
