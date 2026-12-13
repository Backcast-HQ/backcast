---
"@backcast/semantic": minor
"@backcast/web": minor
---

The metric catalog gains GA4's **Engaged sessions**, **Site engagement rate**, **Key events** and **Site revenue (GA4)**, Search Console's **Average search position** (impression-weighted, lower is better), and Klaviyo's **Email recipients**, **Email bounces**, **Email bounce rate**, **Email conversions** and **Email conversion value**, all read from columns already landed (ADR 0032). `search_position_impressions` is an internal intermediate: the API answers it, but `LISTED_METRICS`, which the report builder, targets and the MCP server's metric list now read, leaves it out.
