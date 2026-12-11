---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

A platform's day counts as the brand's day of the same date, with no warning on every chart (ADR 0028). The query API no longer returns `time_zone_mismatch`. Instead, the connections list says under a connection when its days are counted in another zone than the brand's, and the account picker marks those accounts at connect time, and a GA4 connection's row says how to change the property's zone. A new docs page, Time zones, explains which sources are exact (Shopify, HubSpot) and why ad and analytics platforms' days can't be moved.
