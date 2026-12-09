---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Shopify's three privacy webhooks, at `/api/shopify/webhooks`. Each is checked against the Shopify app's secret. `customers/data_request` and `customers/redact` are acknowledged: Backcast never loads a Shopify customer's details, so there's nothing to return or erase. `shop/redact`, which Shopify sends 48 hours after a store uninstalls the app, deletes every connection to that store in every workspace, with all the data loaded from it, and the Shopify logins only those connections used. `@backcast/db` adds `redactShopifyShop`, `SHOP_DOMAIN` and the system database's `workspaceIds`.
