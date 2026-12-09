---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Shopify's three privacy webhooks, at `/api/shopify/webhooks`. Each is checked against the Shopify app's secret. `customers/data_request` and `customers/redact` are acknowledged: Backcast never loads a Shopify customer's details, so there's nothing to return or erase. `shop/redact`, which Shopify sends 48 hours after a store uninstalls the app, answers at once, then deletes every connection to that store in every workspace, with all the data loaded from it, and every Shopify login for the store that no other connection uses, including ones signed in but never connected. `@backcast/db` adds `redactShopifyShop`, `SHOP_DOMAIN`, `credentialsContext` and the system database's `workspaceIds`.
