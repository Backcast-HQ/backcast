# @backcast/connector-judge-me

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
- 757c244: New Judge.me connector package (ADR 0047): a shop's published product and store reviews, counted by the day each was created in the brand's zone, by subject, star rating, verified buyers and Shopify product, from the shop's domain and private API token. Reviews are counted, never kept: no reviewer, email, phone, IP address, review id or text reaches Backcast, raw included, and of the shop only its name and domain are read. Reviews awaiting curation, spam and archived reviews don't count. Each daily pass lists every review, so an edit, unpublish or deletion leaves its day.

  Upgrade: none.

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0
