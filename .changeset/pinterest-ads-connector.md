---
"@backcast/connector-pinterest-ads": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/goals": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/docs": minor
---

Add the Pinterest Ads connector: daily campaign, ad group and ad spend, impressions, clicks, saves
and conversions per ad account, from Pinterest's asynchronous reports, in the account's own time
zone and currency. Workspaces can add Pinterest apps under Integrations and connect ad accounts
by signing in with Pinterest (from a brand, or once for the workspace with its accounts mapped to
brands) or pasting a refresh token. Every Pinterest campaign becomes an effort after its sync. Every
metric reads Pinterest as its own source (`spend@pinterest-ads`, `ad_conversions@pinterest-ads`);
it's never added to another platform's numbers, and the Channel field template counts it as paid
social.
