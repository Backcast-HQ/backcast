---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

Queries can group and filter by `geo.country` and `geo.region` (ADR 0031): GA4 metrics (all but leads) read from GA4's place re-cut, and Shopify orders, sales and AOV by each order's country and state or province. Other metrics answer null with `not_by_dimension`. Reports show a country by its name, and the report builder offers both as breakdowns.
