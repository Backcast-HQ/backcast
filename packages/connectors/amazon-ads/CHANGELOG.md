# @backcast/connector-amazon-ads

## 0.19.0

### Patch Changes

- @backcast/connectors-sdk@0.19.0

## 0.18.0

### Minor Changes

- 4879815: Add the Amazon Ads connector: Sponsored Products spend, impressions, clicks and 7-day attributed
  purchases and sales per advertiser profile, by campaign, ad group, keyword and search term. Connect
  a profile by pasting a Login with Amazon client and refresh token in a brand, or paste the login
  once on Integrations and map its profiles to brands. Every metric reads Amazon as its own source
  (`spend@amazon-ads`, `ad_conversions@amazon-ads`); it's never added to another platform's numbers,
  and the Channel field template gives it a value of its own, Retail media.
- bef4869: Sign in with Amazon to connect Amazon Ads: migration 0098 adds the `amazon` platform app kind, so a workspace adds its Login with Amazon client under Integrations once and people sign in through it, picking the region (North America, Europe or Far East) the advertising accounts are in. A pasted refresh token still works.

  Upgrade: none. The migration runs on start.

### Patch Changes

- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
  - @backcast/connectors-sdk@0.18.0
