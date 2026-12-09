---
"@backcast/connector-shopify": minor
"@backcast/worker": patch
---

Shopify gains an orders stream: one row per order with when it was placed, its cancellation and its source, so connected stores fill the Orders and AOV metrics. The customer key stays null until the connector SDK can give connectors a workspace key to hash with; no customer id is ever landed.
