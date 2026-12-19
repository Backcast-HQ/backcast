---
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/connector-facebook-pages": minor
"@backcast/connector-instagram": minor
"@backcast/docs": patch
---

Organic post performance (ADR 0052). A new warehouse table, `wh.social_post_snapshot` (migration
0107), holds each post's lifetime counters as read on a day, with its age then, so posts can be
compared at the same age. Facebook Pages and Instagram read each post's counters every day for its
first 30 days, then on days 60 and 90 (a new connection reads every post of the last two years once,
at its real age); YouTube's come from its per-video days as running totals. A grant that can't read
post insights skips them, and the account's totals keep syncing.

Upgrade: none.
