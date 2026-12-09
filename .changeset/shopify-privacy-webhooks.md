---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Shopify's three privacy webhooks, at `/api/shopify/webhooks`. Each is checked against the Shopify app's secret. `customers/data_request` and `customers/redact` are acknowledged: Backcast never loads a Shopify customer's details, so there's nothing to return or erase. `shop/redact`, which Shopify sends 48 hours after a store uninstalls the app, answers at once, then in every workspace deletes the Shopify logins that store granted this app before uninstalling, and the connections they serve, with all the data loaded from them. A connection made by pasting the store's own custom-app token stays: signing in now records the app's client id with the login, and a pasted token is marked as pasted. Logins it can't judge (granted to a different app, made after the uninstall, or with a token Shopify doesn't plainly refuse) are kept and logged for a person to check. Every request is logged on arrival, and an erasure that skips anything logs an error asking for a check by hand. `@backcast/db` adds `shopifyLoginsFor`, `judgeShopifyLogins`, `eraseShopifyLogins`, `SHOP_DOMAIN`, `PASTED_SHOPIFY_APP`, `credentialsContext` and the system database's `workspaceIds`.
