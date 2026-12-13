---
"@backcast/connector-linkedin-ads": minor
"@backcast/warehouse": minor
---

LinkedIn Ads reads each ad (creative) per day: spend, impressions, clicks, video views and
conversions, with its name, format, status and landing page, every 6 hours (ADR 0035). Campaigns
and ads also read how far video plays got (25%, 50%, 75%, the end), and the warehouse keeps each
campaign's group. Creatives load into the ad tables with no ad group, since LinkedIn has none.
