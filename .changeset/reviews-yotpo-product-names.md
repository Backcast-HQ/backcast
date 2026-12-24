---
"@backcast/connector-yotpo": minor
"@backcast/docs": patch
---

Yotpo now names the products in the review product breakdown (ADR 0047, #344). Its reviews carry only the store's product id, so the connector looks the names up in Yotpo's product catalog (`GET /core/v3/stores/{store_id}/products` by `external_ids`, 100 a call, once per sync) with the same token, and `review.product` shows titles instead of ids. Only each product's name is kept. An account that can't read the catalog keeps its counts and shows ids, as before.

Upgrade: none.
