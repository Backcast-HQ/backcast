---
"@backcast/db": minor
"@backcast/semantic": minor
"@backcast/docs": patch
---

Ad clicks can be unknown (ADR 0051). A platform with nothing to click, like streaming TV, leaves
clicks empty rather than writing 0. Clicks, CTR and cost per click then show no data for it instead
of 0, and the click rates count impressions, spend and conversions only where clicks are reported.

Upgrade: none.
