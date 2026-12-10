---
"@backcast/connector-shopify": patch
"@backcast/db": patch
"@backcast/web": patch
"@backcast/worker": patch
"@backcast/docs": patch
---

Signing in with Shopify works again for apps created on or after 1 December 2026. Backcast now asks
for Shopify's expiring offline tokens (`expiring=1`), keeps the refresh token and both expiry
times sealed with the login, and refreshes the hourly access token before it lapses, saving each
rotated refresh token under the login's lock. The refresh uses the secret of the workspace's
Shopify app, which is never copied into the login, so rotating it under Apps reaches every store.
A refresh token Shopify refuses, or one unused for 90 days, marks the login "Needs a login".
Signing in to a store again moves an older login onto an expiring token and keeps its
connections, and Shopify's shop/redact still erases logins whose grant the uninstall revoked.

Upgrade: Shopify stops accepting tokens that never expire from public apps on 1 April 2027. If
your workspace connected stores by signing in through a public Shopify app before this release,
sign in to each store again before then (Add a connection, Shopify); the login keeps its
connections. Logins through custom apps, and tokens pasted from a store's own app, keep working.
