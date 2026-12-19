---
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/connector-facebook-pages": minor
"@backcast/connector-instagram": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": minor
"@backcast/docs": patch
---

Organic post performance (ADR 0052). A new warehouse table, `wh.social_post_snapshot` (migration
0107), holds each post's lifetime counters as read on a day, with its age then, so posts can be
compared at the same age. Facebook Pages and Instagram read each post's counters every day for its
first 30 days, then on days 60 and 90 (a new connection reads every post of the last two years once,
at its real age); YouTube's come from its per-video days as running totals. A grant that can't read
post insights skips them, and the account's totals keep syncing.

New metrics measure posts at the same age: **Post views**, **Post reach**, **Post engagements**,
**Post engagement rate**, **Posts measured** and views, reach and engagements **per post**, each at
1, 7 and 30 days, by the day a post was published; and **Posts published**. They split by new post
dimensions (`post.id`, `post.caption`, `post.format`, `post.published_date`, `post.weekday`,
`post.hour`, the last three in the brand's time zone), which a custom field's rules can read.

Upgrade: none.
