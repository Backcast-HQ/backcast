---
"@backcast/web": minor
"@backcast/semantic": minor
---

The Fields page's metric builder (ADR 0044, Stack B step 4), behind `BACKCAST_CUSTOM_METRICS` with `BACKCAST_SOURCED_METRICS`: a **Custom metrics** section lists the brand's own metrics, each with its value over the last 30 days, its source, its steps in words and its change log. **New metric** filters a metric by conditions on each of its sources' dimensions, or calculates one metric with another or a number, then scales it. As it's built the server says what it saves as: a metric of its one source, or a blend the moment a second source is in it, which the builder says above **Save blend**. A calculated blend's **Edit** opens the same builder. The semantic layer gains `metricKeySources`, and `builtMetricKey` gives what a definition adds up.

Upgrade: none
