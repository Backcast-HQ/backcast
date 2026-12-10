---
"@backcast/connector-shopify": patch
"@backcast/db": patch
---

A Shopify sign-in whose non-expiring token Shopify won't exchange for an expiring one now keeps syncing with that token. The exchange is tried again a day later. Until now a refusal marked the store "Needs a login", even though its token still worked.
