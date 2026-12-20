---
"@backcast/db": patch
"@backcast/docs": patch
---

Data retention never deletes old months of review counts (ADR 0047): a brand's total reviews and
lifetime rating add up every review since its first, so dropping a month would lower them in months
still kept. Migration 0113 makes `drop_expired_partition` refuse `wh.review_daily` and
`wh.review_product_daily`, and the retention job's kept-whole list names them.
