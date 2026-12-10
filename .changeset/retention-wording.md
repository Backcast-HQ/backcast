---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/ui": minor
"@backcast/web": minor
---

Say when data retention removed the data (ADR 0025). With `BACKCAST_WH_RETENTION_MONTHS` set, a query whose range starts before the first day kept carries an additive `data_retention` warning (`months`, `removed_before`) in the API, MCP and the AI. Dashboards, reports, the report builder's tables and charts say "Removed by your data retention setting (N months)" instead of "No data" for a period entirely past the limit, with a note when a range reaches back past it. A target whose period is entirely past the limit says the same (`data_retention` in MCP's `target_pacing`), and one partly past says its earlier days aren't counted.
