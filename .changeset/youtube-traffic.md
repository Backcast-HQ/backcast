---
"@backcast/connector-youtube": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
"@backcast/demo": minor
---

YouTube views and watch time by traffic source and content type (ADR 0022). A new
`traffic_daily` stream reads every traffic source and content type of each Pacific day, restated
for 60 days, into `wh.social_traffic_daily` (migration 0072). The query dimensions
`social.traffic_source` and `social.content_type` split social video views, watch time and
average view duration by them, and the demo channel has them too.
