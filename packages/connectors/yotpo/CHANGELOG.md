# @backcast/connector-yotpo

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [25c5278]
  - @backcast/connectors-sdk@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0

## 0.21.0

### Minor Changes

- 4ca62f7: New Yotpo connector package (ADR 0047, #344): a store's published product and site reviews, counted by the day each was created in the brand's zone, by subject, star rating, verified buyers and Shopify product, from the store ID and API secret. Reviews are counted, never kept: no reviewer, email, order id, review id or text reaches Backcast, raw included. Unpublished, archived and syndicated reviews don't count. Each daily pass lists every review, so an unpublish or deletion leaves its day, and an hourly quick window reads the last two weeks.

  Upgrade: none.

- da5770a: Yotpo now names the products in the review product breakdown (ADR 0047, #344). Its reviews carry only the store's product id, so the connector looks the names up in Yotpo's product catalog (`GET /core/v3/stores/{store_id}/products` by `external_ids`, 100 a call, once per sync) with the same token, and `review.product` shows titles instead of ids. Only each product's name is kept. An account that can't read the catalog keeps its counts and shows ids, as before.

  Upgrade: none.

### Patch Changes

- @backcast/connectors-sdk@0.21.0
