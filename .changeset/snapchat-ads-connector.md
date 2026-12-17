---
"@backcast/connector-snapchat-ads": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/goals": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/docs": minor
---

Add the Snapchat Ads connector: daily campaign, ad squad and ad spend, impressions, swipe ups,
video views and conversions per ad account, from Snap's Marketing API, in the account's own time
zone and currency. Workspaces can add Snapchat apps under Integrations and connect ad accounts by
signing in with Snapchat (from a brand, or once for the workspace with its accounts mapped to
brands) or pasting a refresh token. Every Snapchat campaign becomes an effort after its sync. Every
metric reads Snapchat as its own source (`spend@snapchat-ads`, `ad_conversions@snapchat-ads`); it's
never added to another platform's numbers, and the Channel field template counts it as paid social.
