---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
"@backcast/docs": patch
---

Show which sheets and CSV files feed each custom metric, and warn when one is summed across more than one. A sheet or CSV connection's card lists the custom metrics it **Feeds** and which other connections each is summed with. The query API adds `meta.custom_metrics` (each custom metric asked for, with the connections in reports that feed it) and a `custom_metric_mixed_sources` warning when a custom metric adds up rows from more than one connection, since custom metrics have no unit yet and the sheets' currencies or units may differ.
