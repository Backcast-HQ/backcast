---
"@backcast/connector-yotpo": minor
"@backcast/docs": patch
---

New Yotpo connector package (ADR 0047, #344): a store's published product and site reviews, counted by the day each was created in the brand's zone, by subject, star rating, verified buyers and Shopify product, from the store ID and API secret. Reviews are counted, never kept: no reviewer, email, order id, review id or text reaches Backcast, raw included. Unpublished, archived and syndicated reviews don't count. Each daily pass lists every review, so an unpublish or deletion leaves its day, and an hourly quick window reads the last two weeks.

Upgrade: none.
