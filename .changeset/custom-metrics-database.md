---
"@backcast/core": minor
"@backcast/db": minor
---

Custom metrics in the database (ADR 0044, Stack B step 1): migration 0086 adds custom metrics and their change log, with the schemas and helpers to make, edit, archive, restore and delete them. A custom metric's definition is a tree of filtered and calculated steps over any metric with its source, a blend or another custom metric; it reads one source and is asked for as `metric.<key>@<source>`. One that a report, target, custom metric or blend reads can only be archived, and a blend a custom metric reads can't be deleted either. Nothing reads them yet, and they stay behind `BACKCAST_CUSTOM_METRICS`.

Upgrade: none
