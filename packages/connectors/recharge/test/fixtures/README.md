# Recharge fixtures

`recordings.json` is **built by hand from Recharge's public API reference, version 2021-11**
(https://developer.rechargepayments.com/2021-11/), not recorded from a live store: none was
available when the connector was written. Every id, name, email, address and number is made up
(store `90001` "Demo Subscriptions Store" on the token `demo-recharge-token`, subscriptions
`70001` to `70006`, charges `50001` to `50006`). The objects carry customer, address and order
fields on purpose, so the tests show none of them reaches a row.

It holds the token's `GET /token_information` and `GET /store` answers, and every subscription and
charge as `GET /subscriptions` and `GET /charges` would list them. `test/replay.ts` answers the
connector's requests from it as Recharge's server would: it filters by `status` and the
`updated_at_*`, `processed_at_*` and `created_at_*` bounds, sorts by `updated_at`, and pages by
`limit` with an opaque `next_cursor` that carries the filters, refusing a cursor sent with other
filters. One fixture answers every window a sync or a backfill plans.

## What the reference leaves open, and these fixtures assume

A recording from a real store must confirm each of these (ADR 0048, open question 7, and its
"Amended at build" section):

- **Time zones.** Every timestamp (`created_at`, `updated_at`, `cancelled_at`, `processed_at`, <!-- us-english-ignore: Recharge's own field -->
  `expires_at`) carries an offset, as the reference's examples do (`+00:00`). The connector
  refuses one without, rather than guess its zone.
- **Discounts in `subtotal_price`.** A charge's `subtotal_price` is after discounts (here
  `50001`: line items 36.00 less 3.60 discount is 32.40). `subscription_revenue` is
  `subtotal_price - total_refunds`; if a real store shows discounts aren't taken off, the binding
  takes `total_discounts` off too.
- **`read_orders` covers charges** for a token a merchant makes, as the reference says.
- **Cancellation reasons** are the store's short list. How many distinct values a real store has
  sets whether they need folding to the 50 most common.
- **Filters and paging.** `updated_at_min`, `updated_at_max`, `processed_at_min` and
  `processed_at_max` take `YYYY-MM-DDTHH:MM:SS` in UTC; `sort_by=updated_at-asc` works with them;
  `limit` goes up to 250; a request with `cursor` carries only `cursor` and `limit`; the last page
  has a null `next_cursor`. `status=active` lists only active subscriptions, and no `status` lists
  every one, whatever its status.
- **`updated_at` moves** on every change Backcast reports: a cancellation, a reactivation, a
  product or price change, and a refund on a charge.
- **A paid charge stays paid.** A `success` charge only ever moves to `refunded` or
  `partially_refunded`, so a charge once landed never has to be removed.
- **Field shapes.** Ids are JSON numbers; amounts are decimal strings (JSON numbers are read too);
  `order_interval_frequency` and `quantity` are whole numbers or digit strings;
  `external_product_id` and `external_variant_id` are objects with an `ecommerce` string; statuses,
  `type` and `order_interval_unit` are lowercase (the connector lowercases them anyway).
- **Product names.** A subscription names its product in `product_title`, as the 2021-11 object
  does; ADR 0048's table says `title`, which the connector reads when `product_title` is missing.
- **Line items.** A charge's `line_items[].total_price` includes the line's `tax_due`, so a line net
  of tax is `total_price - tax_due`; `purchase_item_type` is `subscription` or `onetime`.
- **Token information.** `token_information.scopes` lists scope names such as
  `read_subscriptions` and `write_orders`, and `expires_at` is null for a token that never expires.
- **Store.** `store.id` is the store's id, `store.currency` an ISO code and
  `store.timezone.iana_name` an IANA zone.
- **Errors.** An expired or deleted token gets 401; a scope the token lacks, 403; a full bucket,
  429, with or without `Retry-After`.
- **Sales channel on Shopify.** Recharge's renewal orders reach Shopify under Recharge's app, and
  first orders through Shopify's checkout as Online Store. The app's exact name on Shopify orders
  goes in the docs page once a real store shows it.

**Before the Beta label comes off, re-record every answer here from a real Recharge store's
token**: check each point above, strip the token, ids, names and every customer field, and check
the connector still passes.
