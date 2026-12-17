---
"@backcast/connector-reddit-ads": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/goals": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/docs": minor
---

Add the Reddit Ads connector: daily campaign, ad group and ad spend, impressions, clicks and
conversions per ad account, from Reddit's Ads API, in the account's own time zone and currency.
Workspaces can add Reddit apps under Integrations and connect ad accounts by signing in with Reddit
(from a brand, or once for the workspace with its accounts mapped to brands) or pasting a refresh
token. Every Reddit campaign becomes an effort after its sync. Every metric reads Reddit as its own
source (`spend@reddit-ads`, `ad_conversions@reddit-ads`); it's never added to another platform's
numbers, and the Channel field template counts it as paid social.
