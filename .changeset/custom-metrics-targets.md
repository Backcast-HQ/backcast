---
"@backcast/db": minor
"@backcast/web": minor
---

Targets on custom metrics (ADR 0044, Stack B step 5): migration 0089 lets a target name a custom metric (`metric.<key>@<source>`) or a picked field (`field.<id>@<source>`). With `BACKCAST_CUSTOM_METRICS` on, the target form lists the brand's custom metrics, a target on one is measured through the semantic layer and named with its source, and it's paced through the period only when the metric adds up over days.

Upgrade: none
