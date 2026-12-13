---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

A platform's day counts as the brand's day of the same date, without a warning on every chart (ADR 0028), and the query API no longer returns `time_zone_mismatch`. Instead, the connections list notes a connection whose days are counted in a different time zone from the brand's, the account picker marks those accounts when you connect, and a GA4 connection says how to change the property's time zone. A new docs page, Time zones, explains which sources are exact (Shopify, HubSpot) and why ad and analytics platforms' days can't be shifted.
