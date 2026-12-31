# @backcast/connector-shopify

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0

## 0.23.0

### Patch Changes

- eeb4712: A very long value can no longer slow down the patterns that clean up numbers, web addresses and order attribution. The one that mattered most checks an order's landing page for email addresses, since anyone who visits a store can choose that address.
- Updated dependencies [25c5278]
  - @backcast/connectors-sdk@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0

## 0.21.0

### Patch Changes

- @backcast/connectors-sdk@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0

## 0.19.0

### Patch Changes

- @backcast/connectors-sdk@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
  - @backcast/connectors-sdk@0.18.0

## 0.17.0

### Patch Changes

- @backcast/connectors-sdk@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [a09cf1f]
- Updated dependencies [41d7329]
  - @backcast/connectors-sdk@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [572b319]
  - @backcast/connectors-sdk@0.15.0

## 0.14.0

### Patch Changes

- @backcast/connectors-sdk@0.14.0

## 0.13.0

### Minor Changes

- 8e5fac0: Reports by country and region (ADR 0031). Backcast now records where sessions, orders and sales happened, at state or province level and never finer:

  - GA4 adds a stream of sessions by country, region and channel group.
  - Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on the order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place.

  Queries group and filter by `geo.country` and `geo.region`: GA4 metrics (all but leads), and Shopify orders, sales and AOV by each order's place. Other metrics answer null with `not_by_dimension`. The report builder offers both as breakdowns, and reports show a country by its name.

  A report chart by country or by state or region can be drawn as a map: one metric shaded on the world by country or on US states, with the largest places listed under it and every place in a table. The outlines (US Census Bureau and Natural Earth, public domain) are served by Backcast itself and fetched only by a page with a map.

  The demo brand's sessions and orders are spread across every US state and a few places abroad.

- ddad6d3: Distinct customers and cohorts from Shopify (ADR 0034). Shopify orders and their sales now keep a pseudonymous customer key: the workspace's keyed hash of the customer's Shopify ID. The ID itself is never stored.

  The connector reads the customer only where the app was granted the optional `read_customers` scope. A shop that refuses level 1 protected customer data loads its orders with no key, as it already does without addresses. Guest checkouts and test orders have no key.

  New metrics:

  - **Customers** and **Returning customers** count each customer once per period and group, across a workspace's stores, never by adding up the days' counts.
  - **Orders per customer**, **Revenue per customer** and **Returning customer share** are built from them and from the orders and net sales that have a customer key, so guest checkouts are left out of both parts.

  A new dimension, `customer.cohort`, is the month of a customer's first order.

  Shopify's `customers/redact` webhook now erases the customer in the workspace at once: their pseudonym is cleared from every order, sale line and raw row, and kept on an erasure list so later syncs and reloads land them as nobody. `customers/data_request` logs how many orders hold the pseudonym.

  Migration 0070 adds the customer key to Shopify sales, workspace-wide customer indexes and the erasure list. It also builds an index on `raw.records`, which Postgres can't build concurrently on a partitioned table, so on a large raw table, raw writes wait while it builds.

- a57657c: Shopify orders and their sales now record new vs returning customers and where the order came from (ADR 0034). New vs returning comes from Shopify's customer order index, so no customer ID is read. Each order also keeps its sales channel, first discount code, and the last visit before it: landing page path, referring host, visit source and UTM tags. Migration 0067 adds the columns to Shopify orders and sales.

  New metrics: new and returning customer orders, new and returning customer revenue, returning customer rate and cost per new customer.

  Orders and sales split and filter by `order.customer_type`, `order.sales_channel`, `order.discount_code`, `order.landing_page`, `order.referring_site`, `order.visit_source` and `order.utm_*`.

  Syncs read orders in smaller pages (100, down from 250). Orders loaded before the upgrade have none of this until the next full reload. The demo store's orders carry it.

- c277224: Shopify sales lines keep the product they sold (ADR 0034): the title and variant as sold, the vendor, the SKU and the product type (migration 0064). Queries, reports, the MCP server and the assistant can split and filter sales, discounts, returns, taxes and units by `product.title`, `product.variant`, `product.vendor`, `product.type` and `product.sku`. Orders and AOV answer null with a `not_by_dimension` warning. Syncs read sales in smaller pages (25 orders, down from 40). Sales loaded before the upgrade have no product until the next full reload. The demo store sells a small coffee catalog.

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
