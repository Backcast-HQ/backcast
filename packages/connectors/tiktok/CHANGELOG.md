# @backcast/connector-tiktok

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0
  - @backcast/connector-tiktok-ads@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [25c5278]
  - @backcast/connectors-sdk@0.23.0
  - @backcast/connector-tiktok-ads@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0
  - @backcast/connector-tiktok-ads@0.22.0

## 0.21.0

### Minor Changes

- 4dbf516: Instagram and organic TikTok read the address each platform gives for a post (ADR 0054): the media's
  `permalink` on Instagram and the video's `share_url` on TikTok, landed in `wh.social_posts.permalink`.
  Only an `https://` address of at most 2,048 characters is kept; anything else is stored as null. A
  row that carries none leaves a stored address alone.

  Upgrade: none. Recent posts get their permalink on the next sync (Instagram's 60-day re-read,
  TikTok's weekly whole listing); older ones stay null.

### Patch Changes

- @backcast/connectors-sdk@0.21.0
  - @backcast/connector-tiktok-ads@0.21.0

## 0.20.0

### Minor Changes

- da2d949: New organic TikTok and Pinterest connector packages (ADR 0050), each its own source apart from TikTok Ads and Pinterest Ads.

  - **TikTok** reads one TikTok account through TikTok's Accounts API, signed in by the account holder through the workspace's TikTok app: video views (organic and paid, as TikTok counts them), likes, comments and shares by day, the follower total by day, and the posts the account published. Accounts with Advanced Access or verification add reach and follower gains and losses, and Verified Business Accounts bio link clicks; a figure an account's tier doesn't get is left empty, never 0. TikTok looks back 60 days, so history starts there and grows from the day the account is connected.
  - **Pinterest** reads a business profile's organic impressions, Pin clicks, outbound clicks, saves and engagements by day, and its follower count, through the same app, login and permissions as Pinterest Ads. A login offers its own business profile and the owner of each ad account it can read. Pinterest looks back 90 days.

  Both are in beta, built from the platforms' references. The TikTok Ads and Pinterest Ads packages export their clients for them to share.

  Upgrade: none.

### Patch Changes

- 1a77f76: Organic TikTok and Pinterest land in the organic social tables and the metric catalog (ADR 0050), each by its own source key, `@tiktok` and `@pinterest`, never added to TikTok Ads' or Pinterest Ads'. The worker syncs both.

  - New metric **Social outbound clicks** (`social_outbound_clicks`): clicks off the platform to a link the account set, a Pin's destination or a TikTok bio link.
  - TikTok answers social video views (labeled "organic and paid", as TikTok counts them), likes, comments, shares, engagements, outbound clicks (bio link clicks), reach, new followers, followers lost, net followers, followers and posts published.
  - Pinterest answers social impressions, social clicks (Pin clicks), outbound clicks, saves, its own engagements and followers. It has no social engagements or engagement rate rather than an undercount: build Pinterest's own rate as a custom metric of its engagements over its impressions.

  Upgrade: none.

- Updated dependencies [da2d949]
- Updated dependencies [c2efebf]
  - @backcast/connector-tiktok-ads@0.20.0
  - @backcast/connectors-sdk@0.20.0
