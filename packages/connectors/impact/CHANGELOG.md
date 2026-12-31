# @backcast/connector-impact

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

- bd5c8f5: New Impact.com connector package (ADR 0056, issue #336): a brand's affiliate actions, counted per brand day by partner, state (pending, approved or reversed) and currency, with the sale amounts and commissions summed exactly. It connects with an API token's account SID and auth token, reads every program's actions by event date in ranges Impact accepts, backfills just under three years, and re-reads 90 days so approvals and reversals move each sale to its new state on its own day. No order id, customer, IP address or promo code is kept. No clicks yet: Impact documents no clicks-by-partner-by-day report that can be checked without an account. The worker syncs it.

  Upgrade: none.

### Patch Changes

- @backcast/connectors-sdk@0.21.0
