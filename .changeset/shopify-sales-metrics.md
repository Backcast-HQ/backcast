---
"@backcast/semantic": minor
---

Shopify taxes, shipping, total sales, units sold, units returned, net units sold and units per order are metrics (ADR 0034). They are read from the sales lines already loaded, so no resync is needed. Taxes and shipping net out returns. Total sales is net sales plus shipping, duties, fees and taxes, as Shopify's sales report counts it.
