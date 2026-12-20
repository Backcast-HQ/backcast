---
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": minor
"@backcast/docs": patch
---

New SEO metrics from Semrush (ADR 0022, as ADR 0036 changes it), each asked for as Semrush's own (`@semrush`). A domain's monthly figures: **Organic keywords**, **Estimated organic traffic**, **Organic traffic value**, **Backlinks**, **Referring domains** and **Authority Score**, levels as of a calendar month that answer only for one whole month of one domain in one market, never summed across months, domains or markets (`not_by_period` otherwise), and no data, never 0, for a month without a figure. Rank tracking: **Keywords tracked** and **Keywords ranked** beside the existing **Keywords in top 3** and **Keywords in top 10**, each campaign's latest checked day in the period, **Average rank** and **Visibility** as means over the keyword-days that report them, and **Estimated traffic from tracked keywords**. **Organic keywords in top 3** and **in top 10** join the catalog with no source yet. New breakdowns: `seo.domain` (the brand's own domain, or each competitor saved on the brand, which only this breakdown reads), `seo.market` and `rank.keyword`. The metric reference gains an SEO page.

Upgrade: none.
