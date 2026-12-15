---
"@backcast/web": patch
---

A funnel never divides one source by another (ADR 0042). With metrics by source, a step shows its share of the step before only when both come from the same source; Google Ads clicks, then Shopify orders, shows both steps with "No share between sources" between them, and the builder says why and points at a ratio blend on the Fields page.

Upgrade: none
