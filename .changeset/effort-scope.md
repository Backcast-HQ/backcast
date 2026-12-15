---
"@backcast/semantic": minor
---

The semantic layer reads metrics for efforts (ADR 0011, 0042): only the rows of their linked campaigns, sends and flows. An effort on one platform reads that source; one across platforms is the effort's blend, with each platform's part beside the total. Store-wide metrics (a store's sales, a site's sessions) can't be cut to an effort and answer null. Internal for now: the query API, `/v1` and MCP have no effort filter.

Upgrade: none
