---
"@backcast/core": minor
"@backcast/reporting": minor
"@backcast/ai": patch
"@backcast/web": minor
---

Custom metrics in reports, files, MCP and the assistant (ADR 0044, Stack B step 5), behind `BACKCAST_CUSTOM_METRICS` with `BACKCAST_SOURCED_METRICS`: a report module takes `metric.<key>@<source>` beside sourced keys and blends, the picker lists the brand's custom metrics under **Custom metrics**, and each is named, formatted and exported like a connector's metric ("Brand spend · Google Ads", "Brand spend (Google Ads)"). MCP's `list_metrics` gives them as `team_metrics`, `query_metrics` takes their keys, and the assistant states one as the team's metric with its source.

Upgrade: none
