---
"@backcast/connector-microsoft-ads": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/goals": minor
"@backcast/docs": minor
---

Add the Microsoft Advertising connector: daily campaign spend, impressions, clicks, conversions and
revenue, conversions per goal, and the same by ad group, keyword and search term, in each account's
own time zone and currency. Workspaces can add Microsoft apps, with their developer token, under
Integrations, and connect accounts by signing in with Microsoft (from a brand, or once for the
workspace with its accounts mapped to brands) or pasting a refresh token. Every metric reads it as
its own source (`spend@microsoft-ads`); it's never added to another platform's numbers, and the
Channel field template puts its campaigns beside Google's.
