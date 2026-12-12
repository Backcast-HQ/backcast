---
"@backcast/connector-google-ads": minor
"@backcast/warehouse": minor
---

Google Ads reads reach (unique users) per Monday-to-Sunday week and per calendar month for each
video, display, Demand Gen and app campaign, with the same period's impressions, once a day (ADR
0035). It lands in wh.ad_reach and is never added up across periods or campaigns.
