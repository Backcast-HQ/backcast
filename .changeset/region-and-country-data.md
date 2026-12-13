---
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/connector-ga4": minor
"@backcast/connector-shopify": minor
"@backcast/demo": minor
---

Backcast now lands where sessions, orders and sales happened, at state or province level, never finer (ADR 0031). GA4 adds a `geo_daily` stream (sessions by country, region and channel group) into the new `wh.web_geo_daily` re-cut, and Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on its order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place. The demo brand's sessions and orders are spread across every US state and a few places abroad.
