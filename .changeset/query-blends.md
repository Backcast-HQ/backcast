---
"@backcast/core": minor
"@backcast/db": minor
"@backcast/semantic": minor
---

Blends in the query API (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: ask for a team's blend as `blend.<key>`, a sum or a ratio of sums of sourced parts, each converted on its own day first. Every row carries the blend's `parts`, `meta.blends` describes it, and a blend of several platforms' own claims warns `attribution_overlap`. A blend is checked against the metric catalog before it's stored.
