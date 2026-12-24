# Skio connector

Reads a store's subscriptions and a daily count of the active ones from Skio's GraphQL API:
https://code.skio.com/. Built to ADR 0057. Skio is its own source, for subscriptions only: it
writes no charges, because Skio's API gives no refunds or payment status, and it binds no store
revenue or order input, which stay Shopify's.

## Connecting

A login is the API token a store's Skio dashboard makes (API & Integrations, then API), sent as
`Authorization: API <token>` to `POST https://graphql.skio.com/v1/graphql`. A token reaches one
store, so the login has no identity key: the core fingerprints the token (ADR 0010).

Skio can't limit a token to reading: the same API can cancel, pause and reschedule subscriptions.
So the connector only ever sends queries. `skioQuery` refuses any document that isn't one, and
`test/no-mutation.test.ts` fails the build if any file in this package holds a GraphQL mutation.

Skio has no query for the store without its id, so the store (`Site`: id, currency, zone) is read
through the first subscription or product, each of which names it. Every check and read refuses a
token for another store than the connection's `siteId`. The connection takes the brand's reporting
zone (`timeZone: null`), so every day is the brand's; the store's own zone is kept on each row as
`storeTimeZone`, or the brand's where Skio has none.

## Streams

| Stream                  | Grain    | Restated by      | Notes                                                                           |
| ----------------------- | -------- | ---------------- | ------------------------------------------------------------------------------- |
| `subscriptions`         | record   | `subscriptionId` | One row per subscription line, dated its last change. No live-id listing.       |
| `subscription_snapshot` | snapshot | the day          | The live lines of `ACTIVE`, `FAILED` and `UNDER_REVIEW` subscriptions, counted. |

Each subscription line is a row, as one Recharge subscription is: its own product, variant, price
(`priceWithoutDiscount`), quantity and prepaid flag, with the subscription's status, created and
canceled times, billing interval and cancellation reason. Its `subscriptionId` is the numeric part
of the line's Shopify id (`gid://shopify/SubscriptionLine/<digits>`); a line without one fails the
run, as ADR 0057 says, rather than loosen the warehouse column.

- **Status.** `ACTIVE`, `FAILED` (in dunning) and `UNDER_REVIEW` are `active`; `PAUSED` is
  `paused`; Skio's canceled status is `cancelled`. A line's `removedAt` makes its row `cancelled` <!-- us-english-ignore: the column's own value -->
  on that day, with no reason. A row's cancellation is the earlier of the two.
- **Interval.** `BillingPolicy { interval, intervalCount }`. A year of n is a month of 12n.
- **Cancellation reason.** The `reason` picked in the subscription's latest cancel flow session
  that has one, one line, trimmed, capped at 200 characters, on canceled subscriptions only. The
  query never asks for `otherReasonBody`, the customer's own words.

An incremental read lists every subscription changed, or with a line changed, since the earlier
of the last clean read's start less two days and the window's first day, so the trailing 60 days
are read again every sync. A backfill window lists by the same change times, a day wider each side
for zones, keeping rows whose day falls in it. Subscriptions backfill ten years and their oldest
window reads everything changed before its end, so every subscription the store ever had loads.
Lists page by id (`id > last`), 100 at a time, so a subscription changing mid-read is never
skipped. Skio can't list every live id, so a deleted subscription stays as last seen.

The query asks for nothing about a customer: no `StorefrontUser`, address, payment method, order,
note or custom attributes. Rows are built field by field, so none could reach raw anyway.

## Limits and errors

Skio allows 30,000 requests a minute per store, a query depth of four and 100 fields a query; the
connector's queries keep inside both. Errors usually come with HTTP 200 and an `errors` list:
`access-denied` (or a 401 or 403) asks for a new token, a 429 or a rate-limit error waits, an
internal error or a 5xx is transient, anything else permanent. Only the error's code is kept. A
timestamp without an offset fails the run rather than be guessed at.
