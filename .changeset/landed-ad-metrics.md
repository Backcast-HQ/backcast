---
"@backcast/semantic": minor
---

The metric catalog gains the ad platforms' own numbers, with no setup (ADR 0032): **Ad conversions** and **Ad conversion value** (Google Ads' conversions plus Meta's and TikTok's purchases), **Cost per ad conversion**, **Ad conversion rate** and **Ad conversion ROAS**, **Ad leads** (Meta's and LinkedIn's lead form actions) and **Cost per ad lead**, and Meta's **Link clicks**, **Post engagements** and **Appointments scheduled**. A binding can name the `providers` it reads, and a rate paired on such an input reads only those platforms' spend and clicks. A breakdown group takes 0 on a reported day only from connections whose rows it holds, so a campaign on a platform that doesn't report a metric has no data for it, not 0. Ad conversions, their value and ad leads summed over more than one platform warn `attribution_overlap`.
