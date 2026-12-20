---
"@backcast/db": minor
"@backcast/warehouse": minor
---

The warehouse gains the product review tables of ADR 0047: `wh.review_daily` (each day's published reviews by subject, product or store, and star rating, with their rating sum and each platform's verified count, 0 on a day with none), `wh.review_product_daily` (the same product reviews by Shopify product, only the days a product had one) and `wh.review_products` (each product's title and handle from its latest review). Reviews are counted, never kept: no review id, reviewer, text or order lands anywhere. Okendo and Judge.me map into them, each under its own connection, so their counts are never added together.

Upgrade: none.
