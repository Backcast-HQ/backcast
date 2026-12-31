# @backcast/connector-okendo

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

### Patch Changes

- @backcast/connectors-sdk@0.21.0

## 0.20.0

### Minor Changes

- c2efebf: Okendo and Judge.me reviews now restate their whole history every day, 20 years back, as ADR 0047
  decided. A review of any age that's unpublished, deleted or re-rated leaves its day by the next
  daily pass, and a new connection loads 20 years of reviews instead of ten. The connector SDK allows
  a restatement window and backfill of up to 7,305 days (`MAX_WINDOW_DAYS`), up from 366 and 3,660,
  and its contract tests check that a stream reading its whole history every pass has nothing older
  to backfill.
- b65fb81: New Okendo connector package (ADR 0047): a store's published product reviews, counted by the day each was created in the brand's zone, by star rating, verified reviews and Shopify product, from the store's Okendo User ID and Merchant API key. Reviews are counted, never kept: no reviewer, email, order, review id or text reaches Backcast, raw included. Pending, rejected, syndicated and test reviews don't count. A daily pass lists every published review, so an edit, unpublish or deletion leaves its day the next morning.

  Upgrade: none.

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0
