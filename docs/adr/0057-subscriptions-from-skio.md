# 0057. Subscriptions from Skio

- Status: Accepted (2026-12-24)
- Amends: [0048](0048-subscriptions-from-recharge.md) (Skio binds the subscription metrics as its
  own source, as open question 5 recommended; `wh.subscriptions.status` gains `paused`). Follows
  [0042](0042-never-blend-sources.md) (Skio is its own source, never added to Recharge's or
  Shopify's figures) and [0041](0041-live-id-restatement.md) (which Skio can't take part in; see
  item 6).
- Date: 2026-12-23
- Issue: [#350](https://github.com/Backcast-HQ/backcast/issues/350)

## Context

Skio is a subscription app for Shopify, an alternative to Recharge. ADR 0048 built Recharge's
subscriptions, charges and daily snapshot, and its open question 5, accepted, says each other
subscription app binds the same metrics as its own source, under a short ADR naming its fields.
This is Skio's.

Everything below is from Skio's API docs, read on December 23, 2026: the GraphQL reference at
[code.skio.com](https://code.skio.com/), its REST export at
[code.skio.com/rest-api](https://code.skio.com/rest-api/), and
[Using the Skio API](https://help.skio.com/docs/using-the-skio-api).

### What Skio's API gives

- **Auth.** `POST https://graphql.skio.com/v1/graphql` with `Authorization: API <token>`. A token
  reaches only its own store. Skio documents no scopes and no way to read a token's expiry, and the
  same API can cancel, pause and reschedule subscriptions, so a stored token can most likely change
  them.
- **Subscriptions.** `id` (a UUID), `platformId` (the Shopify subscription contract's GID),
  `status` (`ACTIVE`, `PAUSED`, `CANCELLED`, `FAILED` while in dunning, `UNDER_REVIEW`), <!-- us-english-ignore: Skio's own value -->
  `createdAt`, `updatedAt`, `cancelledAt` and `currencyCode`, with timestamps in ISO 8601 with an
  offset. The interval is `BillingPolicy { interval (DAY, WEEK, MONTH or YEAR), intervalCount }`.
  A subscription holds one or more `SubscriptionLines`, each with its product and variant (Shopify
  ids and titles), `quantity`, `priceWithoutDiscount`, `isPrepaid` and `removedAt`.
- **Cancellation reasons.** `CancelFlowSessions { CancelFlowReason { reason } }`, the reason the
  customer picked. A free-text `otherReasonBody` exists alongside it.
- **Store.** `Site { currencyCode, ianaTimezone }`.
- **Incremental reads.** Filter on `updatedAt` and sort by `updatedAt` and `id`, paged by offset;
  30,000 requests a minute per store. The REST export pages by cursor at 5 requests a second.
- **Orders.** `processedAt`, `cancelledAt`, `totalPrice` and per-line prices, taxes and discounts,
  but **no refunds and no payment status** anywhere in either API, no order subtotal, and no field
  saying whether an order was the checkout or a renewal.
- **Not there.** No deleted-subscription marker, and nothing listing every live id for a check
  like ADR 0041's.

## Decision

1. **Skio is its own source, for subscriptions only.** One provider, `skio`, with its own connector
   package and connections. A connection is one Skio store. It fills `wh.subscriptions`,
   `wh.subscription_products` and `wh.subscription_snapshot`. It writes no
   `wh.subscription_charges`, because without refunds or payment status a charge's status and
   `subscription_revenue` (subtotal less refunds) can't be filled honestly. So
   `subscription_revenue@skio`, `subscription_refunds@skio` and the charge metrics answer no data.
   Skio's orders are Shopify orders, so their revenue is already in `revenue@shopify`, split by
   ADR 0034's `sales_channel`.
2. **One row per subscription line.** Recharge has one product per subscription, so a customer
   subscribing to two products has two subscriptions there. Skio's lines map to the same thing:
   each line is a row in `wh.subscriptions`, with its own product, variant, price, quantity and
   prepaid flag, and the subscription's status, dates, interval and cancellation reason. So
   `subscriptions_new@skio` counts product subscriptions, as `@recharge` does. A line's
   `removedAt` cancels that row on that day. The row's id is the numeric part of the line's
   Shopify id. If a real store shows that id isn't numeric, the build stops and comes back here
   rather than loosening the column.
3. **Status.** `wh.subscriptions.status` gains `paused`, through a migration with up and down
   tests. `ACTIVE`, `FAILED` and `UNDER_REVIEW` are `active`: a subscription in dunning or review
   is still live. `PAUSED` is `paused`, and
   `CANCELLED` is `cancelled`. The snapshot and `subscriptions_active` count `active` only. A <!-- us-english-ignore: Skio's and the column's own values -->
   pause isn't a cancellation, so it isn't churn. Recharge never writes `paused`.
4. **Intervals.** A yearly interval of n is stored as `month` with frequency 12n, which is exact,
   so `interval_unit` stays as it is.
5. **Cancellation reasons.** From the cancel flow's chosen `reason` only, trimmed and capped as
   ADR 0048 does. The connector never asks for `otherReasonBody`, since that's the customer's own
   words.
6. **Restatement and deletions.** Each sync reads subscriptions updated since the last run, plus
   the trailing two months, and the snapshot is read daily. Skio can't tell Backcast that a
   subscription was deleted, so Skio takes no part in ADR 0041's weekly live-id check. Its docs
   page says so.
7. **The token.** A connection stores the token Skio's dashboard makes, with envelope encryption,
   never logged or returned to the browser. Because Skio can't limit a token to reading, the setup
   page says the token can change subscriptions. The connector sends only queries, never a
   mutation, and a test fails the build if its package contains a GraphQL mutation.
8. **Not read: Skio's daily metrics.** `getDailyRevenueMetrics` returns Skio's own daily counts and
   revenue, but they're Skio's computed figures, its latest day can be incomplete, and they don't
   fit the snapshot's product and interval key.

## Consequences

- Brands on Skio get new, active, canceled and paused subscriptions, churn and cancellation reasons,
  by product and interval, next to Recharge's metrics and never added to them.
- Subscription revenue from Skio answers no data. Teams read Skio orders' revenue from Shopify by
  sales channel. If Skio adds refunds, a later change fills charges.
- One migration: a wider status check on `wh.subscriptions`.
- A deleted Skio subscription stays in Backcast's history as last seen.
- A stored Skio token can change subscriptions, which the setup page states plainly.

## Open questions

Settled when accepted: the maintainer took every recommended answer below on December 24, 2026.
The build PRs make the checks these answers call for.

1. **Build Skio without charges?** Recommended: yes. Subscriptions, churn and reasons are the most
   asked-for parts, and revenue is already in Shopify.
2. **A `paused` status?** Recommended: yes, as item 3. The other choice, counting paused as active,
   would overstate active subscriptions.
3. **Lines as subscriptions?** Recommended: yes, as item 2, to match Recharge's counts. The other
   choice, one row per Skio subscription with no product, loses the product split.
4. **Store a token that can write?** Recommended: yes, with the setup page's warning and the
   no-mutation test. It's the only way Skio offers.
