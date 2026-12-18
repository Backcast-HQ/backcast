# AdRoll fixtures

These responses are **built from AdRoll's documented GraphQL schema and an assumed response
shape**, not recorded from a live advertisable: none was available when the connector was written.
Every id, name and number is made up (`Demo Advertisable`, advertisable `DEMOADVERTISABLE000001`).

AdRoll documents its reporting schema (the `advertisable` and `campaign` roots, `byEID`, `byEIDs`,
`metrics(start, end, currency)` over `[start, end)`, and the `Metric` fields as `Decimal`s) but shows
no answer for these queries. Assumed shapes, each needing re-recording from a real advertisable:

- **`Advertisable.campaigns`** as a list of campaigns with `eid` and `name`, read in the same query
  as the advertisable's `currency`.
- **`MetricForCampaign`** (the `byDate` rows under a campaign's metrics) as carrying `date`,
  `impressions`, `clicks`, `cost`, `viewThroughs`, `clickThroughs`, `viewRevenue` and
  `clickRevenue`, as the `Metric` type does. The schema page doesn't show this type's fields.
- **`Decimal`s** as plain JSON numbers. The connector also takes strings, and a count written as
  `12.0`; it refuses an exponent.
- **`date`** as `YYYY-MM-DD`. The connector also takes a time after the date.
- **The days** as UTC days (see the package README).
- **Amounts** (`cost`, the revenue fields) as decimals in the currency asked for, not micros or
  cents.
- **The reply** in the GraphQL form `{ "data": ... }`, with errors in `errors[]` as `{ id, msg }`
  (AdRoll's reporting overview) or `{ message }` (GraphQL's).

Each recording keeps the `request` body it answers (the query and variables), since every query
posts to the same URL; the contract test matches on it. Days with nothing are left out, and the
advertisable has no data before 2026-10-20, so the backfill reads empty answers. Deliberate oddity:
campaign `DEMOCAMPAIGN0000000003` has a blank name (named by its id).

`recordings.json` was written by a throwaway script from the requests the connector makes for the
contract harness's windows (today 2026-12-07). The token only ever goes in the `Authorization`
header, never a URL.

**Before release, re-record every file here from a real advertisable**, strip tokens, ids and names,
and check the connector still passes.
