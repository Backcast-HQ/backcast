# Meta Ads fixtures

These responses are **built by hand from the Marketing API reference** (Graph API v26.0), not
recorded from a live ad account: none was available when the connector was written. Every id,
name and number is made up (`Demo Campaign 1`, ad account `act_1234567890`, business
`1000000000001`).

They follow the documented shapes: Insights rows carry every number as a string, `actions`,
`action_values`, `conversions` and `conversion_values` as arrays of `{ action_type, value }`, and
`paging.cursors.after` with `paging.next` only when another page exists. Responses carry the
`x-app-usage`, `x-ad-account-usage` and `x-business-use-case-usage` headers. Request URLs are exact,
with the token sent in the `Authorization` header and never in the URL.

`recordings.json` was written by a throwaway script from the connector's own URL builder, so the
URLs match what the connector asks for.

**Before release, re-record every file here from a real development ad account**, strip tokens,
ids and names, and check the connector still passes.
