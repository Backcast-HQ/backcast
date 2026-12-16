---
"@backcast/demo": minor
"@backcast/db": patch
---

The demo brand comes with custom metrics (ADR 0044): Brand search spend (a filter), Brand search share of spend and Meta cost per click (calculations over one source), and Paid cost per order (a calculated blend across Google Ads, Meta Ads and Shopify). They're made once, through the same checks as the Fields page's builder, and kept whatever `BACKCAST_CUSTOM_METRICS` says. The custom metric and blend helpers take a null maker for what Backcast makes.

Upgrade: none
