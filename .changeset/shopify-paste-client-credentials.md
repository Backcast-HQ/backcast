---
"@backcast/connector-shopify": patch
"@backcast/db": patch
"@backcast/web": patch
"@backcast/worker": patch
"@backcast/docs": patch
---

Connecting Shopify by pasting now takes a Dev Dashboard app's client ID and secret, since stores
can no longer create custom apps in their admin (from 1 January 2026). Backcast runs Shopify's
client credentials grant for a 24-hour token and gets a new one each day, keeping the secret
sealed with the login. Shopify allows this only for an app and store in the same Shopify
organization; for anything else, the form says to sign in with Shopify. A token from a custom app
made in the store's admin before 2026 still works, under **I have a token from an older custom
app**. A shop domain that isn't one is named before Shopify is asked.

Upgrade: none
