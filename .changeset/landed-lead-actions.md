---
"@backcast/db": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

A brand chooses which Google Ads conversion actions count as its **Ad leads**, on its **Conversions** page beside its purchase actions (ADR 0032). The choice is kept in `brand_lead_actions` (migration 0062, a sibling of `brand_purchase_actions`), and **Ad leads** and **Cost per ad lead** add Google's chosen actions to Meta's and LinkedIn's lead forms, with Google's spend. Until a brand chooses, Google adds no ad leads.
