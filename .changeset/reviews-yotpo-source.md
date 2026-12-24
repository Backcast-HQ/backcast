---
"@backcast/warehouse": minor
"@backcast/semantic": patch
"@backcast/docs": patch
---

Yotpo's review counts land in the product review tables as their own source (ADR 0047, #344), so `new_reviews@yotpo`, `review_rating@yotpo` and the other review metrics read them, never added to Okendo's or Judge.me's. Yotpo's site reviews are `store` reviews under `review.subject`, and a breakdown by `review.product` names Yotpo's products by id, since its reviews carry no product name.

Upgrade: none.
