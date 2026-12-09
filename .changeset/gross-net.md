---
"@backcast/semantic": minor
"@backcast/core": minor
---

Report Shopify revenue as net or gross. A new `revenue_basis` (`net` by default, or `gross` for Shopify's gross sales, before discounts and returns) applies to whole-store revenue and every rate built on it, such as AOV and ROAS. New catalog inputs `gross_sales`, `discounts` and `returns` are signed as Shopify reports them, so gross + discounts + returns = net.
