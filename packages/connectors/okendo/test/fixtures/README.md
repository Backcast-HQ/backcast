# Okendo fixtures

`recordings.json` is **built by hand from Okendo's public Merchant REST API reference, version
2025-02-01** (https://docs.okendo.io/docs/merchant-rest-api/usage) and ADR 0047's reading of it,
not recorded from a live store: none was available when the connector was written. Every id, name
and value is made up (User ID `00000000-0000-4000-a000-000000000001`, reviews `…8000-000000000001`
to `…013`). The reviews carry reviewer, order, title and body fields on purpose, so the tests show
none of them reaches a row or a log.

`test/replay.ts` answers the connector's requests from it as Okendo's server would: it checks Basic
Auth and the version header, filters `GET /reviews` by `status` (default `approved`),
`isSyndicated` and `dateFrom`, lists newest first, and pages by `limit` with a relative `nextUrl`.

## What the reference leaves open, and these fixtures assume

A recording from a real store must confirm each of these before the Beta label comes off:

- **The answer's shape.** `{ "reviews": [...], "nextUrl": "/reviews?..." }`, with `nextUrl`
  relative to `https://api.okendo.io/enterprise` and absent on the last page.
- **Filters.** `status=approved`, `isSyndicated=false` and `dateFrom` (an ISO date-time, on
  creation) are accepted together; `limit` goes up to 100.
- **Field shapes.** `rating` is a whole number 1 to 5, `dateCreated` an ISO instant with its zone,
  `productId` `shopify-<digits>`, `productName` the product's current name, `reviewer.isVerified` a
  boolean, `syndicatedFromSubscriberId` absent on a store's own reviews.
- **Imported reviews** keep their original creation date (ADR 0047, open question 4).
- **Errors.** 401 for a wrong User ID or key, 403 for a store without Merchant API access, 429 when
  over 2 calls a second.

Re-record by listing a real store's reviews, strip every id, name, email, title, body and order to
made-up values, and check the connector still passes.
