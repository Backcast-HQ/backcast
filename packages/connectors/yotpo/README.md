# Yotpo connector

Counts a store's published product and site reviews from Yotpo's Reviews API, v1:
https://docs.yotpo.com/from/ugc/reference/retrieve-all-reviews. Built to ADR 0047 (issue #344).
Yotpo is its own source: its counts are never added to another review app's.

## Connecting

A login is the store's ID (Yotpo also calls it the app key) and its API secret, both from Yotpo's
store settings; only account admins can see the secret. The connector trades the secret for an
access token at `POST https://api.yotpo.com/core/v3/stores/{store_id}/access_tokens` once a run
and sends the token as `X-Yotpo-Token`. Yotpo documents no expiry; on a 401 with a token it already
held, the client asks for a fresh one once, as Yotpo's guide says. The pair reaches one store, so
the login has no identity key: the core fingerprints it (ADR 0010). `listAccounts` and `check` list
one review; `check` also refuses credentials for another store than the connection's `storeId`.
401 asks for new credentials; 403 says the account may not include API access. The connection
takes the brand's reporting zone.

## Streams

| Stream                  | Grain | Key                   | Notes                                                                                  |
| ----------------------- | ----- | --------------------- | -------------------------------------------------------------------------------------- |
| `reviews_daily`         | day   | `subject`, `rating`   | Every day from the earliest published review, product and store, five ratings, 0s too. |
| `review_products_daily` | day   | `productId`, `rating` | Re-cut of the product rows by Shopify product: only product-days with a review.        |

A review counts when it's published (Yotpo lists only published reviews by default; the connector
also drops any with `deleted` or `archived` set) and native (`source=native`: a syndicated copy is
another store's review), on the day of its `created_at` in the connection's zone. The sku
`yotpo_site_reviews` is a store review. `verifiedReviews` counts `reviewer_type: verified_buyer`.
A product review's `sku` is the store's own product id; when it's digits it's read as the Shopify
product id, and any other sku counts in the totals but not by product. Yotpo's reviews carry no
product name, so `productTitle` is null and a breakdown by product shows the id.

A full pass lists every published review (`page`, `count=100`, until a short page; a repeated page
or more than 3,000 pages fails the run) and serves every window and both streams from one listing,
kept 15 minutes. Windows no longer than the 14-day quick window list with `since_date` (the day
before the window); the earliest review's day, which their zeros start from, is the stream's cursor
from the last full pass. Restatement and history are 7,305 days (ADR 0047).

Each review is read field by field and dropped once counted: no reviewer name, email, order id,
user reference, review id, title or content reaches raw. A creation time without a zone fails the
run.

## Pacing and errors

Yotpo allows 5,000 calls a minute per app key. The client spaces each store's calls 200 ms apart
and, on a 429, waits at least 2 seconds and sends the call again, five times at most. 5xx and 408
are transient; anything else permanent.
