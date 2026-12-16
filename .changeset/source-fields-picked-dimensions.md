---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/docs": patch
---

Picked dimensions in queries (ADR 0044, Stack A step 5), behind `BACKCAST_SOURCE_FIELDS`. `group_by` and `filter` take `<provider>.<field>`, such as `ga4.custom_event.form_id`: a dimension a team picked from a source, read from the pick's own rows. That source's standard metrics the pick landed (such as `event_count@ga4`) and its picked metrics of the same family split by it; any other metric answers null with `not_by_dimension`. Picked metrics that count people now answer at each stored day, week and month, never summed across them. New warnings: `overlapping_values` says a picked dimension's values overlap for a metric, so they have no total, and `picked_dimension_missing_connection` names a connection of the source that didn't pick the dimension. The OpenAPI spec is regenerated.
