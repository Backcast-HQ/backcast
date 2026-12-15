---
"@backcast/core": minor
"@backcast/semantic": minor
---

Custom metrics in the semantic layer and the query API (ADR 0044, Stack B step 2), behind `BACKCAST_CUSTOM_METRICS`, off by default. With it on (and `BACKCAST_SOURCED_METRICS`), `metric.<key>@<source>` asks for one of the brand's custom metrics, beside sourced keys and blends, and `meta.metrics` describes each one asked for. A custom metric is checked when it's saved: everything it reads exists and has a source in the brand, it never reads itself however deep, units agree where they add, a rate is never added to anything, a number only multiplies or divides, and one that reads two sources is refused as a blend. Each answer adds up every metric it reads over the period first and calculates after, so a ratio is a ratio of sums; filters apply per row, as a field's rules do.

Upgrade: none
