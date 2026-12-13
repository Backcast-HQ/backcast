---
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/connector-google-ads": minor
"@backcast/connector-meta-ads": minor
"@backcast/connector-linkedin-ads": minor
"@backcast/connector-tiktok-ads": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": minor
---

Reach and frequency from the ad platforms (ADR 0035). Once a day, Google Ads, Meta Ads, LinkedIn Ads and TikTok Ads read reach (unique people) per Monday-to-Sunday week and per calendar month, with the same period's impressions:

- Google Ads: for each video, display, Demand Gen and app campaign.
- Meta Ads: for each campaign and the whole ad account.
- LinkedIn Ads: approximate member reach, for each campaign and the whole ad account, in UTC weeks and months, with weeks going back about six months, as LinkedIn's daily data does.
- TikTok Ads: for each campaign and the whole advertiser.

Reach is kept at the platform's own week or month (migration 0068), and a period's reach is never added to another's, or across campaigns. **Reach** reads it, and the new **Frequency** metric divides the period's impressions by its reach. A row has a value only when it covers exactly one stored week or month of one account, or of one campaign when split or filtered by campaign. Anything wider is null, with a new `not_by_period` warning, never a sum.
