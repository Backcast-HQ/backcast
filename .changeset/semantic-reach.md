---
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": minor
---

Reach reads wh.ad_reach at the platform's own week or month, and the new Frequency metric divides that
period's impressions by its reach (ADR 0035). A row has a value only when it covers exactly one stored
week or month of one account, or of one campaign when split or filtered by campaign; anything wider
is null with a new `not_by_period` warning, never a sum.
