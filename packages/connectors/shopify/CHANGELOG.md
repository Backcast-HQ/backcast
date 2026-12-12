# @backcast/connector-shopify

## 0.13.0

### Minor Changes

- 8e5fac0: Backcast now lands where sessions, orders and sales happened, at state or province level, never finer (ADR 0031). GA4 adds a `geo_daily` stream (sessions by country, region and channel group) into the new `wh.web_geo_daily` re-cut, and Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on its order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place. The demo brand's sessions and orders are spread across every US state and a few places abroad.

### Patch Changes

- Updated dependencies [3b9cc7c]
- Updated dependencies [74b724a]
  - @backcast/connectors-sdk@0.13.0

## 0.12.0

### Patch Changes

- @backcast/connectors-sdk@0.12.0

## 0.11.0

### Patch Changes

- 4317a6d: A Shopify sign-in whose non-expiring token Shopify won't exchange for an expiring one now keeps syncing with that token. The exchange is tried again a day later. Until now a refusal marked the store "Needs a login", even though its token still worked.
- 1f3b1e1: A Shopify sign-in from before expiring offline tokens is exchanged for an expiring pair on the next sync, when the workspace app is still in Settings. The merchant doesn't have to sign in again. Pasted tokens and a pasted app's client credentials are left as they are. Shopify rejects non-expiring tokens from public apps on 2027-04-01.
- @backcast/connectors-sdk@0.11.0

## 0.10.0

### Patch Changes

- 6cc9317: Signing in with Shopify works again for apps created on or after 1 December 2026. Backcast now asks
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

- a5deccd: Connecting Shopify by pasting now takes a Dev Dashboard app's client ID and secret, since stores
  can no longer create custom apps in their admin (from 1 January 2026). Backcast runs Shopify's
  client credentials grant for a 24-hour token and gets a new one each day, keeping the secret
  sealed with the login. Shopify allows this only for an app and store in the same Shopify
  organization; for anything else, the form says to sign in with Shopify. A token from a custom app
  made in the store's admin before 2026 still works, under **I have a token from an older custom
  app**. A shop domain that isn't one is named before Shopify is asked.

  Upgrade: none

- @backcast/connectors-sdk@0.10.0

## 0.9.0

### Patch Changes

- @backcast/connectors-sdk@0.9.0

## 0.8.0

### Patch Changes

- @backcast/connectors-sdk@0.8.0

## 0.7.0

### Patch Changes

- @backcast/connectors-sdk@0.7.0

## 0.6.0

### Patch Changes

- @backcast/connectors-sdk@0.6.0

## 0.5.0

### Patch Changes

- @backcast/connectors-sdk@0.5.0

## 0.4.0

### Minor Changes

- bd9baba: Shopify gains an orders stream: one row per order with when it was placed, its cancellation and its source, so connected stores fill the Orders and AOV metrics. The customer key stays null until the connector SDK can give connectors a workspace key to hash with; no customer id is ever landed.

### Patch Changes

- Updated dependencies [31fe64a]
  - @backcast/connectors-sdk@0.4.0

## 0.3.0

### Minor Changes

- 0a7dd50: The Shopify connector's `sales` stream: every sale on each order's sales agreements, in shop money as exact decimals, timed to the instant and restated by order, read from the Admin GraphQL API (2026-10). Orders whose agreements or sales overflow a page are read in full. It waits out short THROTTLED refills, reports the shop's cost bucket, refreshes expiring offline tokens with their rotating refresh token, describes the shop's zone and currency, and requires `read_all_orders`, without which Shopify silently drops orders over 60 days old.

### Patch Changes

- Updated dependencies [37f18af]
  - @backcast/connectors-sdk@0.3.0

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
