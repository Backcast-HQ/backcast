# Skio fixtures

`recordings.json` is **built by hand from Skio's public API reference**
(https://code.skio.com/, read December 24, 2026) and its guide
(https://help.skio.com/docs/using-the-skio-api), not recorded from a live store: none was
available when the connector was written. Every id, name, email, address and number is made up
(store `5a1e0000-0000-4000-8000-000000000001` on the token `demo-skio-token`, subscriptions
`50000000-…-0101` to `…-0108`, lines `310001` to `310009`). The objects carry customer fields,
notes, custom attributes and a cancel flow's `otherReasonBody` on purpose, so the tests show none
of them reaches a row.

It holds the store (`Site`), one product, and every subscription with its lines, billing policy
and cancel flow sessions. `test/replay.ts` answers the connector's requests from it as Skio's
endpoint would: it checks `Authorization: API <token>`, sends errors with HTTP 200 and an
`errors` list, filters `Subscriptions` by the `where` variable (`_and`, `_or`, `_gt`, `_gte`,
`_lte`, `_in` and the rest, a list relationship matching when any of its items does), sorts by id
and cuts at `limit`. It refuses anything that isn't a query, and a query deeper than four levels or
wider than 100 fields. One fixture answers every window a sync or a backfill plans.

## What the reference leaves open, and these fixtures assume

A recording from a real store must confirm each of these (ADR 0057, and its "Amended at build"
section):

- **Line ids.** A subscription line's `platformId` is `gid://shopify/SubscriptionLine/<digits>`,
  as the reference's example shows. Shopify's own subscription line ids may not be numeric; if a
  real store's aren't, the connector stops and ADR 0057 goes back to the maintainer rather than
  the warehouse column being loosened. A line with no `platformId` stops it too.
- **Time zones.** Every `timestamptz` carries an offset, as the reference says
  (`2025-03-01T17:00:00+00:00`). The connector refuses one without.
- **Amounts.** `priceWithoutDiscount` is a JSON number in major units, as the reference says; no
  store sends more than six decimal places.
- **Statuses.** `status` is one of `ACTIVE`, `PAUSED`, `CANCELLED`, `FAILED` and `UNDER_REVIEW`, <!-- us-english-ignore: Skio's own value -->
  in capitals. Anything else fails the run.
- **Intervals.** `BillingPolicy.interval` is `DAY`, `WEEK`, `MONTH` or `YEAR`, and every
  subscription has a billing policy.
- **Filters and paging.** `where` takes a `Subscription_bool_exp` as a variable; `_or` across the
  subscription's `updatedAt` and its `SubscriptionLines`' `updatedAt` matches a subscription when
  either does; `id: { _gt }` pages by id under `order_by: [{ id: asc }]`; a page of 100 is allowed,
  and a page shorter than the limit is the last.
- **`updatedAt` moves** on a subscription when its status, interval or cancellation changes, and
  on a line when its quantity, price or `removedAt` changes. Whether a line's change also moves
  the subscription's is unknown, so both are read.
- **Removed lines.** `SubscriptionLines` lists removed lines too, with `removedAt` set, as the
  reference says.
- **Cancellation reasons.** `CancelFlowSessions { createdAt CancelFlowReason { reason } }` holds
  the reason a customer picked; the latest session with a reason is the one that canceled. Stores
  on Skio's newer cancel flows (`CancelFlowV2Sessions`, `CancelFlowV3Sessions`) may record reasons
  there instead, which this connector doesn't read: their canceled subscriptions have no reason.
- **The store.** `Subscriptions(limit: 1) { Site { … } }` and `Products(limit: 1) { Site { … } }`
  name the token's store; `Site.ianaTimezone` can be null.
- **Errors.** A wrong or revoked token answers `access-denied` (or the message "Authentication hook
  unauthorized this request"); the rate-limit error's exact code isn't documented, so a 429 or a
  message naming a rate limit is treated as one.

**Before the Beta label comes off, re-record every answer here from a real Skio store's token**:
check each point above, strip the token, ids, names and every customer field, and check the
connector still passes.
