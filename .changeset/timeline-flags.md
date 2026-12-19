---
"@backcast/db": minor
"@backcast/core": minor
---

Timeline flags (ADR 0053), part one: a brand's notes. A new table, `brand_notes` (migration 0108),
holds text pinned to a day or a run of days, for the whole brand or one connection or campaign,
with a change log of every edit and delete. Notes are internal unless marked shared.

Upgrade: none.
