---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

Queries and reports can group and filter by a source's own breakdowns (ADR 0032): GA4's session channel group, source and medium (`web.channel_group`, `web.source` and `web.medium`), and Search Console's query and device (`search.query` and `search.device`). In the report builder, a module's breakdown and filters offer them as **GA4 channel**, **GA4 source**, **GA4 medium**, **Search query** and **Search device**, beside platform, campaign and the brand's fields. Devices read as Desktop, Mobile and Tablet, and a filter picker lists at most 500 values.

A metric whose source lacks the breakdown answers null with `not_by_dimension`, never 0, and the builder says its source doesn't report it. Search Console's query breakdown leaves out the long tail Search Console folds together. A breakdown by one of these that would return more than 100,000 rows (periods times groups) is refused; campaign and custom breakdowns are unchanged. The MCP server's tool descriptions list the new dimensions.
