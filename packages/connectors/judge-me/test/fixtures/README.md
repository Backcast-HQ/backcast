# Judge.me fixtures

`recordings.json` is **built by hand from Judge.me's public OpenAPI spec**
(https://judge.me/api/docs.yaml) and ADR 0047's reading of it, not recorded from a live shop: none
was available when the connector was written. Every id, name and value is made up (shop
`demo-store.myshopify.com` on the token `demo-judgeme-token`, reviews `300001` to `300013`). The
reviews and the shop carry reviewer, owner, email, phone, IP address, title and body fields on
purpose, so the tests show none of them reaches a row, an account or a log.

`test/replay.ts` answers the connector's requests from it as Judge.me's server would: it checks
`X-Api-Token` and `shop_domain`, answers `GET /shops/info`, and lists every review (published or
not, product and store) newest first, paged by `page` and `per_page`.

## What the spec leaves open, and these fixtures assume

A recording from a real shop must confirm each of these before the Beta label comes off:

- **The list's shape.** `{ "current_page", "per_page", "reviews": [...] }`, `per_page` up to 100,
  a short or empty page after the last review, and the same order on every page of one listing.
- **`/shops/info`** answers `{ "shop": { "name", "domain", ... } }`; the spec gives no schema.
- **Store reviews** have no `product_external_id` (null or absent) (ADR 0047, open question 3).
- **Auto-published reviews** read `curated: ok`, not `not-yet` (open question 2). If they stay
  `not-yet`, the connector must read the shop's auto-publish setting and count them while it's on.
- **Imported reviews** keep their original `created_at` (open question 4).
- **Field shapes.** `rating` is a whole number 1 to 5, `created_at` an ISO instant with its zone,
  `product_external_id` a number, `verified_buyer` a boolean.
- **Order.** Whether the list is newest first: if it is, a quick window could read pages until
  reviews are older than it, instead of one full pass a day.
- **Errors.** 401 for a wrong token or shop, 403 for a plan without API access, 429 if there's a
  limit.

Re-record by listing a real shop's reviews, strip every id, name, email, phone, IP address, title
and body to made-up values, and check the connector still passes.
