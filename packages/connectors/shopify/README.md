# Shopify connector

Reads every sale on a shop's orders from the Admin GraphQL API (2026-10), the way Shopify's own sales
reports count them, timed to the instant and dated in the shop's time zone.

## Connecting

A login is one shop's Admin API token with `read_orders` and `read_all_orders`. Without
`read_all_orders` Shopify silently returns only the last 60 days of orders, so a return on an older
order would never be seen; `check` fails without it, and a backfill past 60 days stops and asks for
a reconnect. Store the shop's `myshopify.com` domain with the
token. An expiring offline token also stores its refresh token and the app's client id; the secret
stays on the workspace app and is lent for a refresh, which saves the rotated refresh token. A
sign-in from before expiring tokens still holds a non-expiring offline token. The next sync
exchanges it for an expiring pair when that app is still in the workspace. If Shopify refuses
the exchange, the token is kept and still used, and the exchange is tried again a day later. Shopify
stops accepting non-expiring tokens from public apps on 2027-04-01. Until then, when the token can't
move by itself (the app was removed, the connection is paused, or Shopify refused the exchange),
Connections and Health ask an owner or admin to reconnect the store, which signs in again and keeps
the connection and its history. A pasted token is left as it is.

A connection's config is the same `shop` domain.

## Streams

| Stream  | Grain  | Key      | Notes                                                                                                                                                                                                             |
| ------- | ------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sales` | record | `saleId` | Every sale on each order's sales agreements: the order, each edit, each return, with line type, quantity, amount, discount and tax in shop money. Restated by order. Test orders are marked and left out on load. |

Each run re-reads the last 60 days: every order created by the window's end and updated since its
start, and every sale on it, whatever day the sale fell on. A return on a months-old order replaces
that order's sales and nothing else.

## Not yet

The `orders` stream (one row per order with a hashed customer key) waits on a way for the connector
to hash with the workspace's key; see the PR that added this connector.
