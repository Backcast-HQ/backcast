# @backcast/connector-omnisend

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

- ee71238: New Omnisend connector package (issue #339): a brand's email, SMS and push campaigns and automations from Omnisend's Reports API, per brand day and channel, with sends, failed deliveries, opens, clicks, unsubscribes, and the orders and revenue Omnisend attributes to them, each message's results on the day it was sent. It connects with the brand's API key, asks Omnisend for days in the brand's own zone, backfills a year, re-reads 60 days, and keeps to Omnisend's 55 report requests a day. Not synced yet: the worker and warehouse pick it up in a following change.

  Upgrade: none.

### Patch Changes

- @backcast/connectors-sdk@0.21.0
