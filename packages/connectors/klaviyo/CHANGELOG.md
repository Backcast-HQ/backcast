# @backcast/connector-klaviyo

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0

## 0.23.0

### Patch Changes

- eeb4712: A very long value can no longer slow down the patterns that clean up numbers, web addresses and order attribution. The one that mattered most checks an order's landing page for email addresses, since anyone who visits a store can choose that address.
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

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0

## 0.19.0

### Patch Changes

- @backcast/connectors-sdk@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
  - @backcast/connectors-sdk@0.18.0

## 0.17.0

### Patch Changes

- @backcast/connectors-sdk@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [a09cf1f]
- Updated dependencies [41d7329]
  - @backcast/connectors-sdk@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [572b319]
  - @backcast/connectors-sdk@0.15.0

## 0.14.0

### Patch Changes

- @backcast/connectors-sdk@0.14.0

## 0.13.0

### Minor Changes

- a5d3994: Klaviyo connects through one app for every account: add a Klaviyo OAuth app under Apps once, and each brand's Klaviyo account installs it when someone signs in with Klaviyo (with PKCE). Its tokens refresh hourly; a private API key still works. Migration 0054 adds the `klaviyo` platform app kind. Signing in again through the same app to the same account updates that login.

### Patch Changes

- Updated dependencies [3b9cc7c]
- Updated dependencies [74b724a]
  - @backcast/connectors-sdk@0.13.0

## 0.12.0

### Patch Changes

- @backcast/connectors-sdk@0.12.0

## 0.11.0

### Patch Changes

- 6e6ed69: A Klaviyo connection's conversion metric can now be chosen. Owners and admins use **Conversion metric** on the connection to pick from the account's own metrics. Until now, an account without a "Placed Order" metric couldn't sync at all. Changing the metric reads the connection's history again. When such an account's sync is refused, its card links to the choice.

  Upgrade: none.

- @backcast/connectors-sdk@0.11.0

## 0.10.0

### Patch Changes

- @backcast/connectors-sdk@0.10.0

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

### Patch Changes

- Updated dependencies [31fe64a]
  - @backcast/connectors-sdk@0.4.0

## 0.3.0

### Minor Changes

- 459a42e: Add the Klaviyo connector: flow performance by day and campaign performance on each campaign's send day, per send channel, from the Reporting API on revision `2025-10-15`. The timeframe is in the account's time zone, per-message results are summed back to their flow or campaign, conversion value stays an exact decimal in the account's currency, and a key for a different account is refused.

### Patch Changes

- Updated dependencies [37f18af]
  - @backcast/connectors-sdk@0.3.0

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
