---
"@backcast/web": minor
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/db": minor
---

Picking a source's own fields, and reading picked dimensions in a team's own fields (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`. Server actions read a source's catalog and check, save, pause and remove picks through the connection's own login, never sending credentials to the browser; a pick something reads can only be paused. A custom dimension's rule, a lookup and a custom metric's filter can read a picked dimension such as `ga4.custom_event.form_id`, which the Fields page's editor now lists among the brand's dimensions.
