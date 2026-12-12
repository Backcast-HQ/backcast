---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": patch
---

Queries can group and filter by a source's own breakdowns (ADR 0032): `web.channel_group`, `web.source` and `web.medium` (GA4's session channel group, source and medium) and `search.query` and `search.device` (Search Console's query and device). A binding declares the columns it has for each, and may name a re-cut it reads only for one: Search Console's query table, with its folded tail left out. A metric whose source lacks the dimension answers null with `not_by_dimension`, never 0. `BUILT_IN_DIMENSIONS` gains the five keys, and `ColumnDimension` names them. A breakdown by one of them that would answer more than `MAX_QUERY_ROWS` (100,000) rows, periods times groups, is refused; campaign and custom breakdowns are unchanged. The MCP server's tool descriptions list the new dimensions.
