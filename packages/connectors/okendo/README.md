# Okendo connector

Counts a store's published product reviews from Okendo's Merchant REST API, version 2025-02-01:
https://docs.okendo.io/docs/merchant-rest-api/quick-start. Built to ADR 0047. Okendo is its own
source: its counts are never added to another review app's.

## Connecting

A login is the store's Okendo User ID and its 32-character Merchant API key, sent with HTTP Basic
Auth to `https://api.okendo.io/enterprise` with `okendo-api-version: 2025-02-01`. The pair reaches
one store, so the login has no identity key: the core fingerprints it (ADR 0010). `listAccounts`
and `check` list one review; `check` also refuses credentials for another store than the
connection's `storeId` (the User ID). 401 asks for new credentials; 403 says the store may need
Okendo to turn on Merchant API access. The connection takes the brand's reporting zone.

## Streams

| Stream                  | Grain | Key                   | Notes                                                                          |
| ----------------------- | ----- | --------------------- | ------------------------------------------------------------------------------ |
| `reviews_daily`         | day   | `subject`, `rating`   | Every day from the earliest published review, all five ratings, 0s written.    |
| `review_products_daily` | day   | `productId`, `rating` | Re-cut of `reviews_daily` by Shopify product: only product-days with a review. |

A review counts when it's `approved`, not syndicated (`isSyndicated=false`, and no
`syndicatedFromSubscriberId`) and not an `admin-test-capture`, on the day of its `dateCreated` in
the connection's zone. `verifiedReviews` counts `reviewer.isVerified`. Product ids are Okendo's
`shopify-<id>` without the prefix; a product from another platform counts in the totals only.

A full pass lists every approved review (`status=approved&isSyndicated=false`, 100 a page,
following `nextUrl`) and serves every window and both streams from one listing, kept 15 minutes.
Windows no longer than the 14-day quick window list with `dateFrom` (the day before the window,
UTC midnight); the earliest review's day, which their zeros start from, is the stream's cursor from
the last full pass. Restatement is 366 days and history 3,660, the most the SDK allows (ADR 0047
asked for 7,305: see its "Amended at build").

Each review is read field by field and dropped once counted: no reviewer, email, location, order,
review id, title, body or media reaches raw. A creation time without a zone fails the run.

## Pacing and errors

Okendo allows 2 calls a second with a small burst. The client spaces each store's calls 500 ms
apart and, on a 429, waits at least 2 seconds and sends the call again, five times at most. 5xx and
408 are transient; anything else permanent. A `nextUrl` that isn't a path on Okendo's API is refused.
