---
"@backcast/db": minor
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
"@backcast/ai": minor
"@backcast/docs": patch
---

Timeline flags (ADR 0053), part one: a brand's notes. A new table, `brand_notes` (migration 0108),
holds text pinned to a day or a run of days, for the whole brand or one connection or campaign,
with a change log of every edit and delete. Notes are internal unless marked shared.

The query API answers timeline flags beside a time series: send `flags: true` (or the kinds you
want) and the answer carries `flags`, by day: the brand's notes, posts published and efforts'
starts and ends, from the sources the metrics read and never another source's. A key that sees
shared targets only gets shared notes only. MCP's `query_metrics` and the assistant read them; the
assistant may cite a note as context, and never says a flag caused a change.

Creative launches come from each ad's days with impressions: an ad's first day is a "creative
launched" flag, several in one ad set on one day one "creative refresh" flag listing them, and its
last day, once 7 days with none follow, a "creative stopped" flag. A new metric, **Ads launched**,
counts ads by their first day with impressions, by platform, campaign, ad set or ad.

Upgrade: none.
