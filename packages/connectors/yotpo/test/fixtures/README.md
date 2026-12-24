# Yotpo fixtures

`recordings.json` is **doc-shaped**: built by hand from Yotpo's public API reference
([retrieve all reviews](https://docs.yotpo.com/from/ugc/reference/retrieve-all-reviews),
[authentication](https://docs.yotpo.com/from/ugc/reference/yotpo-authentication) and
[retrieve products](https://docs.yotpo.com/from/core/reference/retrieve-products), read on
December 23, 2026), not recorded from a live store: none was available when the connector was
written. Every id, name and value is made up (store `DemoYotpoStoreKey…` with the secret
`demo-yotpo-secret` and the token `demo-yotpo-access-token`, reviews `500001` to `500015`,
products `900001` to `900003` with external ids `7000000001`, `7000000002` and `7000000099`). The
reviews carry reviewer name, email, order id, title and content fields on purpose, so the tests
show none of them reaches a row, an account or a log; the products carry every field the reference
lists, so the tests show only the name is kept.

`test/replay.ts` answers the connector's requests from it as the reference describes: it trades the
secret for the token, checks `X-Yotpo-Token`, and lists published reviews (every review with
`deleted=true`), product and site, filtered by `source` and `since_date`, newest first, paged by
`page` and `count`. It lists products by `external_ids` (at most 100, answered whole) or by the
`limit` and `page_info` cursor, as the products reference describes.

## What the reference leaves open, and these fixtures assume

A recording from a real store must confirm each of these before the Beta label comes off:

- **The list's shape.** `{ "reviews": [...] }` with nothing else needed; `count` up to 100; a short
  or empty page after the last review; the same order on every page of one listing. The reference
  shows no total or next-page marker.
- **The token answer.** `{ "access_token": "..." }` from the v3 endpoint, accepted by the v1
  Reviews API in `X-Yotpo-Token`, as the authentication page says.
- **Product ids.** On a Shopify store `sku` is the Shopify product id as digits; site reviews read
  `yotpo_site_reviews`. A store that keys products another way counts in the totals only.
- **`since_date`** compares the creation day in UTC; the connector asks for a day earlier to cover
  zones.
- **Published only by default.** The reference's schema lists `deleted` as defaulting to `true`
  while its text and examples say only published reviews come back without it. The connector
  never sends `deleted` and drops any review with `deleted` or `archived` set, so either reading
  counts the same.
- **Imported reviews** are `native` and keep their original `created_at` (ADR 0047, open question
  4).
- **Field shapes.** `score` a whole number 1 to 5, `created_at` an ISO instant with its zone,
  `sku` a string, `reviewer_type` one of `verified_buyer`, `verified_reviewer`, `anonymous_user`.
- **Product names.** The Core API's `GET /core/v3/stores/{store_id}/products` takes the same
  `X-Yotpo-Token`; its `external_id` is the same id a review's `sku` holds; `external_ids` takes up
  to 100 ids, comma-separated, and answers them all in one response with no `next_page_info`; a
  product Yotpo doesn't have is left out of the answer rather than failing it; `name` is the
  product's title. A 403 there (an account without catalog access) leaves titles null and keeps the
  counts.
- **Errors.** 401 for a wrong secret or token, 403 for an account without API access, 429 above
  the limit.

Re-record by listing a real store's reviews, strip every id, name, email, order id, user reference,
title and content to made-up values, and check the connector still passes.
