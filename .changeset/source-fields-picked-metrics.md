---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/worker": patch
"@backcast/docs": patch
---

Picked metrics in queries (ADR 0044, Stack A step 5, first part), behind `BACKCAST_SOURCE_FIELDS` with `BACKCAST_SOURCED_METRICS`. The query API takes `field.<name>@<source>`, such as `field.all_conversions_value@google-ads`: a metric a team picked from a source, read from its own pick on that source's connections, added over days and connections with amounts converted, never added to another source's. `meta.picked_fields` says what each one is on each connection (the platform's id and label, type, unit, aggregation, status, cadence), and the `picked_field_missing` warning names one the platform no longer offers. Queries wait for the picked stream's complete day, which the worker now records. The OpenAPI spec is regenerated.
