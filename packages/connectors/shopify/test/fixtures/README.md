# Shopify fixtures

These responses are **built by hand from the Admin GraphQL API reference** (2026-10), not recorded
from a live shop: no development store was available when the connector was written. Every id,
name and amount is made up (shop `demo-shop.myshopify.com`, orders `gid://shopify/Order/500000000x`).

They follow the documented shapes: `orders` with `pageInfo` and nested `agreements` and `sales`
connections, money as `MoneyBag.shopMoney` decimal strings, and the `extensions.cost` throttle
status on every response. Each recording lists the request it answers: every GraphQL query posts to
one URL, so `bodyIncludes` picks the answer by the request body.

The `query OrderRows` responses (the orders stream) were added the same way: four made-up orders
`gid://shopify/Order/600000000x` across two pages, and an empty page for older backfill windows.

Product sales carry a made-up `lineItem` (ADR 0034): products `gid://shopify/Product/800000000x`,
one with no SKU and an empty type, one deleted (`product: null`).

`recordings.json` was written by a throwaway script, to keep the nested shapes consistent.

**Before release, re-record every file here from a real development store**, strip tokens, ids
and names, and check the connector still passes.

`oauth.json` holds the token endpoint's answers to a refresh, a non-expiring token's exchange, and a
client-credentials grant, copied from the examples in Shopify's "Migrate to expiring offline access
tokens" and "Authenticate a standalone or API-only app" guides (1-hour access tokens, 90-day
refresh tokens, `401 {"error": "invalid_request"}` for a spent or revoked refresh token,
`400 {"error": "invalid_subject_token"}` when a non-expiring token can't be exchanged), with
made-up tokens.
