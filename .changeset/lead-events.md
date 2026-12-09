---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/semantic": minor
"@backcast/docs": minor
---

Each brand chooses which Google Analytics key events count as its leads, on its Settings page: tick the ones its GA4 reported in the last 90 days, or type names it hasn't reported yet. Leads, and cost per lead, are then the sum of those key events everywhere (ADR 0013, amending 0009). With none chosen, leads still has no source and says so. Migration 0019 adds `brands.lead_events`; `listKeyEvents` lists the key events a brand's GA4 reported.
