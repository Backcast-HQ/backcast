---
"@backcast/connector-linkedin-ads": minor
"@backcast/warehouse": minor
---

LinkedIn Ads reads approximate member reach per Monday-to-Sunday week and per calendar month (UTC),
for each campaign and the whole ad account, with the same period's impressions, once a day (ADR
0035). Weeks go back about six months, as LinkedIn's daily data does. It lands in wh.ad_reach and is
never added up across periods or campaigns.
