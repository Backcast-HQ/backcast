# Judge.me connector

Counts a shop's published product and store reviews from Judge.me's REST API, v1:
https://judge.me/api/docs. Built to ADR 0047. Judge.me is its own source: its counts are never
added to another review app's.

## Connecting

A login is the shop's domain and its private API token (Settings, Integrations, View API token),
sent as `X-Api-Token` with `shop_domain` on every call to `https://api.judge.me/api/v1`. A token
reaches one shop, so the login has no identity key: the core fingerprints it (ADR 0010).
`listAccounts` reads `GET /shops/info` and keeps only the shop's name and domain: the owner's name,
email and phone in the same answer are never read. `check` reads it too, and refuses a login for
another shop than the connection's `shopDomain`. 401 asks for the token again; 403 says the plan
may not include API access. Judge.me's OAuth isn't used (ADR 0047, open question 5). The
connection takes the brand's reporting zone.

## Streams

| Stream                  | Grain | Key                   | Notes                                                                                  |
| ----------------------- | ----- | --------------------- | -------------------------------------------------------------------------------------- |
| `reviews_daily`         | day   | `subject`, `rating`   | Every day from the earliest published review, product and store, five ratings, 0s too. |
| `review_products_daily` | day   | `productId`, `rating` | Re-cut of the product rows by Shopify product: only product-days with a review.        |

A review counts when it's `curated: ok` and not `hidden`, on the day of its `created_at` in the
connection's zone. A review without `product_external_id` is a store review. `verifiedReviews`
counts `verified_buyer`. Reviews awaiting curation (`not-yet`) don't count (ADR 0047, open
question 2).

Judge.me lists reviews with no date filter and no documented order, so every pass lists them all
(`page`, `per_page=100`, until a short page; a repeated page or more than 2,000 pages fails the
run), and both streams refresh once a day (`everyHours: 24`), with no quick window. One listing,
kept 15 minutes, serves every window and both streams. Restatement is 366 days and history 3,660,
the most the SDK allows (ADR 0047 asked for 7,305: see its "Amended at build").

Each review is read field by field and dropped once counted: no reviewer, email, phone, IP
address, review id, title, body or picture reaches raw. A creation time without a zone fails the
run.

## Pacing and errors

Judge.me documents no rate limit. The client sends one call a second per shop and, on a 429, waits
at least 5 seconds and sends the call again, five times at most. 5xx and 408 are transient;
anything else permanent.
