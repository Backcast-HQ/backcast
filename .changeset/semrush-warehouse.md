---
"@backcast/db": minor
"@backcast/warehouse": minor
---

The warehouse gains the SEO rank and domain tables of ADR 0022, in the shape ADR 0036 gives them so a second SEO provider joins without rewriting them: `wh.rank_keywords` (each tracked keyword's tags and search volume), `wh.rank_keyword_daily` (each checked day's position, visibility, estimated traffic and landing URL), `wh.seo_domain_monthly` (a domain's organic and paid figures as of a month, by market) and `wh.seo_backlinks_monthly` (backlinks, referring domains and the provider's own score as of a month). Every row carries its `provider` and is never added to another provider's. Brands keep the competitor domains their SEO connections read (`brands.seo_competitors`, up to 10).

Upgrade: none.
