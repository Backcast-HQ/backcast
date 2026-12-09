---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Shopify's three privacy webhooks, at `/api/shopify/webhooks`. Each is checked against the Shopify app's secret. `customers/data_request` and `customers/redact` are acknowledged: Backcast never loads a Shopify customer's details, so there's nothing to return or erase. `shop/redact`, which Shopify sends 48 hours after a store uninstalls the app, answers at once, then in every workspace deletes the app's logins for that store (signing in now records the app's client id with the login), connected or not, and the connections they serve, with all the data loaded from them. A connection made with the store's own custom-app token stays. `@backcast/db` adds `redactShopifyShop`, `SHOP_DOMAIN`, `credentialsContext` and the system database's `workspaceIds`.
