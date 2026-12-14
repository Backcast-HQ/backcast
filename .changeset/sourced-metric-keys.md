---
"@backcast/core": minor
"@backcast/semantic": minor
---

Sourced metric keys (ADR 0042, step 1), behind `BACKCAST_SOURCED_METRICS`, off by default: the query API takes `<metric>@<source>`, such as `spend@meta-ads` or `custom.offline_leads@<connection id>`, and reads each source on its own, never adding two.
