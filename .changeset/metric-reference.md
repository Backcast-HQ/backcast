---
"@backcast/semantic": patch
"@backcast/docs": patch
---

The docs have a metric reference, generated from the metric catalog by `pnpm metric-docs`: every metric's key, unit, default direction, how it's calculated, the connectors that feed it, the dimensions it splits by and its caveats, grouped by area. A test fails when the committed pages differ from what the catalog generates.
