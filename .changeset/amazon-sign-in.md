---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/connector-amazon-ads": minor
---

Sign in with Amazon to connect Amazon Ads: migration 0098 adds the `amazon` platform app kind, so a workspace adds its Login with Amazon client under Integrations once and people sign in through it, picking the region (North America, Europe or Far East) the advertising accounts are in. A pasted refresh token still works.

Upgrade: none. The migration runs on start.
