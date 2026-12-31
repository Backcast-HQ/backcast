# @backcast/connector-skio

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

- dd09ca9: New Skio connector package (ADR 0057, issue #350): a store's subscriptions from Skio's GraphQL API, one record per subscription line with its product, variant, price, quantity, interval, status (active, paused or canceled) and the reason picked in Skio's cancel flow, and a daily count of the active ones. It connects with the store's API token, only ever sends queries (a test fails the build on any GraphQL mutation in the package), backfills every subscription the store has had, and re-reads what changed since the last sync and the trailing two months. Built from Skio's docs, not yet checked against a real store. Not synced yet: the worker and warehouse pick it up in a following change.

  Upgrade: none.

### Patch Changes

- @backcast/connectors-sdk@0.21.0
