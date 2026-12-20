---
"@backcast/connector-judge-me": minor
"@backcast/docs": patch
---

New Judge.me connector package (ADR 0047): a shop's published product and store reviews, counted by the day each was created in the brand's zone, by subject, star rating, verified buyers and Shopify product, from the shop's domain and private API token. Reviews are counted, never kept: no reviewer, email, phone, IP address, review id or text reaches Backcast, raw included, and of the shop only its name and domain are read. Reviews awaiting curation, spam and archived reviews don't count. Each daily pass lists every review, so an edit, unpublish or deletion leaves its day.

Upgrade: none.
