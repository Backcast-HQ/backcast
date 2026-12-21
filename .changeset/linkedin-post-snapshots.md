---
"@backcast/connector-linkedin-pages": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/docs": patch
---

LinkedIn Pages reads post snapshots (ADR 0052, section 6). A new `post_snapshots` stream reads each of the page's posts' lifetime counts from LinkedIn's share statistics (`shares=List(...)` and `ugcPosts=List(...)`, 20 posts a request) every 6 hours: daily for a post's first 30 days, then on days 60 and 90, and every post of the last 364 days once on a connection's first read. Each lands in `wh.social_post_snapshot` with impressions, unique impressions as reach, clicks, reactions as likes, comments and reposts; LinkedIn gives no views, video views or saves per post. A grant without `r_organization_social` lands nothing and says so in the stream's cursor for the Posts tab, while the page's totals keep syncing. Post engagements, post reach and posts measured (and their per-post forms) now read LinkedIn; post views and the post engagement rate say they have no LinkedIn source instead of answering no data, and posts published counts LinkedIn's posts.

Upgrade: none.
