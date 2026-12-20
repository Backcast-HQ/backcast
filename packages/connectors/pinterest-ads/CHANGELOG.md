# @backcast/connector-pinterest-ads

## 0.19.0

### Patch Changes

- @backcast/connectors-sdk@0.19.0

## 0.18.0

### Minor Changes

- 86636bc: Add the Pinterest Ads connector: daily campaign, ad group and ad spend, impressions, clicks, saves
  and conversions per ad account, from Pinterest's asynchronous reports, in the account's own time
  zone and currency. Workspaces can add Pinterest apps under Integrations and connect ad accounts
  by signing in with Pinterest (from a brand, or once for the workspace with its accounts mapped to
  brands) or pasting a refresh token. Every Pinterest campaign becomes an effort after its sync. Every
  metric reads Pinterest as its own source (`spend@pinterest-ads`, `ad_conversions@pinterest-ads`);
  it's never added to another platform's numbers, and the Channel field template counts it as paid
  social.

### Patch Changes

- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
  - @backcast/connectors-sdk@0.18.0
