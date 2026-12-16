---
"@backcast/core": minor
"@backcast/semantic": minor
---

The query API's answer gains `meta.picked_dimensions` (ADR 0044): each picked dimension a query used, in `group_by`, `filter` or through a field, lookup or custom metric's filter, on each connection that read it, with the platform's id and label, the other dimensions its pick lands it with, its status, cadence and since when the platform dropped it. Additive: `meta.picked_fields` still lists picked metrics only.
