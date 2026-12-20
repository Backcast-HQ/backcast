---
"@backcast/connector-okendo": minor
"@backcast/docs": patch
---

New Okendo connector package (ADR 0047): a store's published product reviews, counted by the day each was created in the brand's zone, by star rating, verified reviews and Shopify product, from the store's Okendo User ID and Merchant API key. Reviews are counted, never kept: no reviewer, email, order, review id or text reaches Backcast, raw included. Pending, rejected, syndicated and test reviews don't count. A daily pass lists every published review, so an edit, unpublish or deletion leaves its day the next morning.

Upgrade: none.
