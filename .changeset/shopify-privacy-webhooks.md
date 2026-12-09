---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Shopify's three privacy webhooks, at `/api/shopify/webhooks`. Each is checked against the Shopify app's secret. `customers/data_request` and `customers/redact` are acknowledged: Backcast never loads a Shopify customer's details, so there's nothing to return or erase. `shop/redact`, which Shopify sends 48 hours after a store uninstalls the app, answers at once, then in every workspace deletes the store's Shopify logins and connections, with all the data loaded from them. Only a connection served by another app's login that records its client id stays; signing in now records the app's client id with the login. Every request is logged on arrival, and an erasure that skips anything logs an error asking for a check by hand. `@backcast/db` adds `redactShopifyShop`, `SHOP_DOMAIN`, `credentialsContext` and the system database's `workspaceIds`.
