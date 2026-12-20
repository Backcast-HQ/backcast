---
"@backcast/connector-tiktok": minor
"@backcast/connector-pinterest": minor
"@backcast/connector-tiktok-ads": patch
"@backcast/connector-pinterest-ads": patch
"@backcast/docs": patch
---

New organic TikTok and Pinterest connector packages (ADR 0050), each its own source apart from TikTok Ads and Pinterest Ads.

- **TikTok** reads one TikTok account through TikTok's Accounts API, signed in by the account holder through the workspace's TikTok app: video views (organic and paid, as TikTok counts them), likes, comments and shares by day, the follower total by day, and the posts the account published. Accounts with Advanced Access or verification add reach and follower gains and losses, and Verified Business Accounts bio link clicks; a figure an account's tier doesn't get is left empty, never 0. TikTok looks back 60 days, so history starts there and grows from the day the account is connected.
- **Pinterest** reads a business profile's organic impressions, Pin clicks, outbound clicks, saves and engagements by day, and its follower count, through the same app, login and permissions as Pinterest Ads. A login offers its own business profile and the owner of each ad account it can read. Pinterest looks back 90 days.

Both are in beta, built from the platforms' references. The TikTok Ads and Pinterest Ads packages export their clients for them to share.

Upgrade: none.
