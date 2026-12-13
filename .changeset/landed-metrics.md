---
"@backcast/semantic": minor
"@backcast/web": minor
---

The metric catalog gains numbers the platforms already report, read from data Backcast already loads, with no setup (ADR 0032):

- From the ad platforms: **Ad conversions** and **Ad conversion value** (Google Ads' conversions plus Meta's and TikTok's purchases), **Cost per ad conversion**, **Ad conversion rate**, **Ad conversion ROAS**, **Ad leads** (Meta's and LinkedIn's lead form actions), **Cost per ad lead**, and Meta's **Link clicks**, **Post engagements** and **Appointments scheduled**. Rates count only the spend and clicks of the platforms that report the metric. Ad conversions, their value and ad leads that add up more than one platform's claims in a row warn `attribution_overlap` (LinkedIn's own form fills never overlap).
- From GA4: **Engaged sessions**, **Site engagement rate**, **Key events** and **Site revenue (GA4)**.
- From Search Console: **Average search position**, weighted by impressions, where lower is better.
- From Klaviyo: **Email recipients**, **Email bounces**, **Email bounce rate**, **Email conversions** and **Email conversion value**.

Breakdowns are stricter about 0, for every metric: a campaign on a platform that doesn't report a metric, or on an account that didn't report that day, has no data for it rather than 0, and a campaign filter that matches nothing in the range is no data, where it was 0. A table that reads only some platforms waits only for those platforms' syncs.

The intermediate behind average search position is answered by the API but left out of the metric lists in the report builder, targets and the MCP server.
