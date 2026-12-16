---
"@backcast/core": minor
"@backcast/db": minor
"@backcast/semantic": minor
"@backcast/goals": patch
"@backcast/reporting": patch
"@backcast/demo": patch
"@backcast/web": minor
---

A custom metric may read any sources your team picks (ADR 0045). The builder saves a custom metric whatever it reads: one of one source is still asked for as `metric.<key>@<source>`, and one of several as `metric.<key>`, with no source. There's no "it will be a blend" notice or **Save blend** button any more. In the query API, `meta.metrics` gives each custom metric's `source` (null across sources) and `sources`, every source it reads; one that adds more than one ad platform's own conversions carries `attribution_overlap`. Targets can be set on one. The demo's **Paid cost per order** is now a custom metric.
