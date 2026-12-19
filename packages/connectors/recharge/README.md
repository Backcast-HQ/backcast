# Recharge connector

Reads a store's subscriptions, the charges that took money and a daily count of the active
subscriptions from Recharge's API, version 2021-11 (V2): https://developer.rechargepayments.com/2021-11/.
Built to ADR 0048. Recharge is its own source: it binds no store revenue or order input, which stay
Shopify's.

## Connecting

A login is one store's API token, made by a merchant in the Recharge admin, sent in
`X-Recharge-Access-Token` with `X-Recharge-Version: 2021-11`. It needs read access to
`read_subscriptions`, `read_orders` (charges) and `read_store`, and nothing else. A token reaches
one store, so the login has no identity key: the core fingerprints the token (ADR 0010).

Listing, every check and every read call `GET /token_information` and refuse a token with any
write scope, without one of the three, or past its `expires_at` (that last one asks for a new
token). Every check and read also calls `GET /store` and refuses a token for another store than
the connection's `storeId`. The connection takes the brand's reporting zone (`timeZone: null`),
so every day is the brand's; the store's own zone is kept on each row as `storeTimeZone`.

## Streams

| Stream                  | Grain    | Restated by      | Notes                                                                                  |
| ----------------------- | -------- | ---------------- | -------------------------------------------------------------------------------------- |
| `subscriptions`         | record   | `subscriptionId` | Dated its last change (`updated_at`); weekly live-id listing of every subscription id. |
| `charges`               | record   | `chargeId`       | Dated when processed; only `success`, `refunded` and `partially_refunded` land.        |
| `subscription_snapshot` | snapshot | the day          | Every `status=active` subscription counted by product, interval and currency.          |

An incremental read lists records with `updated_at_min` set to the last clean read's start (its
cursor) less two days, sorted `updated_at-asc`, whatever the planned window; a first read starts
at the window's first day. A backfill window lists subscriptions by `updated_at` and charges by
`processed_at`, a day wider each side for zones, keeping those whose day falls in it.
Subscriptions backfill ten years and their oldest window reads everything changed before its end,
so every subscription the store ever had loads; charges backfill a year.

Each row is built field by field: no customer, address or order id, email, name, UTM tags,
properties, payment details or `cancellation_reason_comments` reaches raw. A cancellation reason
is one line, trimmed and capped at 200 characters.

## Pacing and errors

Recharge's bucket per token holds 40 calls and leaks 2 a second. The client spaces each token's
calls 500 ms apart and, on a 429, sleeps at least 2 seconds and sends the call again, five times
at most, before leaving it to the runner. 401 asks for a new token, 403 is lost access, 5xx and
408 transient, anything else permanent. A timestamp without an offset fails the run rather than
be guessed at.
