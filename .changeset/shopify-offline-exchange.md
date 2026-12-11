---
"@backcast/connector-shopify": patch
"@backcast/db": patch
---

A Shopify sign-in from before expiring offline tokens is exchanged for an expiring pair on the next sync, when the workspace app is still in Settings. The merchant doesn't have to sign in again. Pasted tokens and a pasted app's client credentials are left as they are. Shopify rejects non-expiring tokens from public apps on 2027-04-01.
