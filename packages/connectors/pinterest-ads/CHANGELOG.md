# @backcast/connector-pinterest-ads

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

- 34d1d3c: Microsoft Advertising, LinkedIn Ads and Pinterest Ads campaign changes now show on charts (ADR
  0053). None of them has a change history the connector can read, so each gains a
  `settings_snapshot` stream, read every 6 hours, and Backcast flags a change from one day to the
  next "on or before" the day it was seen:

  - **Microsoft Advertising**: each campaign's status and daily budget, and each ad group's status
    and bid strategy.
  - **LinkedIn Ads**: each campaign's status and daily budget (LinkedIn has no ad groups).
  - **Pinterest Ads**: each campaign's status and, under campaign budget optimization, daily budget;
    each ad group's status, daily budget and bid strategy.

  Upgrade: none.

### Patch Changes

- da2d949: New organic TikTok and Pinterest connector packages (ADR 0050), each its own source apart from TikTok Ads and Pinterest Ads.

  - **TikTok** reads one TikTok account through TikTok's Accounts API, signed in by the account holder through the workspace's TikTok app: video views (organic and paid, as TikTok counts them), likes, comments and shares by day, the follower total by day, and the posts the account published. Accounts with Advanced Access or verification add reach and follower gains and losses, and Verified Business Accounts bio link clicks; a figure an account's tier doesn't get is left empty, never 0. TikTok looks back 60 days, so history starts there and grows from the day the account is connected.
  - **Pinterest** reads a business profile's organic impressions, Pin clicks, outbound clicks, saves and engagements by day, and its follower count, through the same app, login and permissions as Pinterest Ads. A login offers its own business profile and the owner of each ad account it can read. Pinterest looks back 90 days.

  Both are in beta, built from the platforms' references. The TikTok Ads and Pinterest Ads packages export their clients for them to share.

  Upgrade: none.

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0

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
