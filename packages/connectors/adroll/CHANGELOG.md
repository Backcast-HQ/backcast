# @backcast/connector-adroll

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

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0

## 0.19.0

### Patch Changes

- @backcast/connectors-sdk@0.19.0

## 0.18.0

### Minor Changes

- 60c7108: Add the AdRoll connector: daily campaign spend, impressions, clicks and conversions per
  advertisable, from AdRoll's GraphQL reporting API, in UTC days and the advertisable's own currency.
  Workspaces can add AdRoll apps under Integrations and connect advertisables by signing in with
  AdRoll (from a brand, or once for the workspace with its advertisables mapped to brands) or pasting
  a refresh token. AdRoll's single-use refresh tokens are replaced on every renewal and saved before
  use. Click-through and view-through conversions stay two separate actions, never added together;
  click-through conversions are AdRoll's purchases. Every metric reads AdRoll as its own source
  (`spend@adroll`, `ad_conversions@adroll`), and the Channel field template counts it as
  programmatic.

### Patch Changes

- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
  - @backcast/connectors-sdk@0.18.0
