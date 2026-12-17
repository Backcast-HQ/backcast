---
"@backcast/connector-amazon-ads": minor
"@backcast/warehouse": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/goals": minor
"@backcast/db": minor
"@backcast/docs": minor
---

Add the Amazon Ads connector: Sponsored Products spend, impressions, clicks and 7-day attributed
purchases and sales per advertiser profile, by campaign, ad group, keyword and search term. Connect
a profile by pasting a Login with Amazon client and refresh token in a brand, or paste the login
once on Integrations and map its profiles to brands. Every metric reads Amazon as its own source
(`spend@amazon-ads`, `ad_conversions@amazon-ads`); it's never added to another platform's numbers,
and the Channel field template gives it a value of its own, Retail media.
