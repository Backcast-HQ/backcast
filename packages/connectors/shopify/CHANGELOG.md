# @backcast/connector-shopify

## 0.9.0

### Patch Changes

- @backcast/connectors-sdk@0.9.0

## 0.8.0

### Patch Changes

- @backcast/connectors-sdk@0.8.0

## 0.7.0

### Patch Changes

- @backcast/connectors-sdk@0.7.0

## 0.6.0

### Patch Changes

- @backcast/connectors-sdk@0.6.0

## 0.5.0

### Patch Changes

- @backcast/connectors-sdk@0.5.0

## 0.4.0

### Minor Changes

- bd9baba: Shopify gains an orders stream: one row per order with when it was placed, its cancellation and its source, so connected stores fill the Orders and AOV metrics. The customer key stays null until the connector SDK can give connectors a workspace key to hash with; no customer id is ever landed.

### Patch Changes

- Updated dependencies [31fe64a]
  - @backcast/connectors-sdk@0.4.0

## 0.3.0

### Minor Changes

- 0a7dd50: The Shopify connector's `sales` stream: every sale on each order's sales agreements, in shop money as exact decimals, timed to the instant and restated by order, read from the Admin GraphQL API (2026-10). Orders whose agreements or sales overflow a page are read in full. It waits out short THROTTLED refills, reports the shop's cost bucket, refreshes expiring offline tokens with their rotating refresh token, describes the shop's zone and currency, and requires `read_all_orders`, without which Shopify silently drops orders over 60 days old.

### Patch Changes

- Updated dependencies [37f18af]
  - @backcast/connectors-sdk@0.3.0

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
