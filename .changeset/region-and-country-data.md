---
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/connector-ga4": minor
"@backcast/connector-shopify": minor
"@backcast/demo": minor
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/reporting": minor
"@backcast/ui": minor
"@backcast/web": minor
---

Reports by country and region (ADR 0031). Backcast now records where sessions, orders and sales happened, at state or province level and never finer:

- GA4 adds a stream of sessions by country, region and channel group.
- Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on the order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place.

Queries group and filter by `geo.country` and `geo.region`: GA4 metrics (all but leads), and Shopify orders, sales and AOV by each order's place. Other metrics answer null with `not_by_dimension`. The report builder offers both as breakdowns, and reports show a country by its name.

A report chart by country or by state or region can be drawn as a map: one metric shaded on the world by country or on US states, with the largest places listed under it and every place in a table. The outlines (US Census Bureau and Natural Earth, public domain) are served by Backcast itself and fetched only by a page with a map.

The demo brand's sessions and orders are spread across every US state and a few places abroad.
