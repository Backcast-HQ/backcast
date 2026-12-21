# Criteo fixtures

These responses are **built from Criteo's documented requests and an assumed response shape**,
not recorded from a live advertiser: none was available when the connector was written. Every id,
name and number is made up (`Demo Retargeting`, advertiser `100001`).

Criteo documents the report request (`POST /{version}/statistics/report`, its dimensions and
metrics) and shows its CSV answer, but not the JSON one. Assumed shapes, each needing re-recording
from a real advertiser:

- **The JSON report** as `{ "Rows": [...] }`, one object per entity and day, keyed by the
  dimension and metric names asked for (`CampaignId`, `Campaign`, `AdsetId`, `Adset`, `Day`,
  `Displays`, `Clicks`, `AdvertiserCost`, `SalesPc30d`, `RevenueGeneratedPc30d`, `SalesPv24h`,
  `RevenueGeneratedPv24h`). The connector accepts each value as a string or a plain number, and a
  `Day` with or without a time after the date.
- **Amounts** (`AdvertiserCost`, the revenue metrics) as decimals in the requested currency, not
  micros or cents.
- **The dates** sent as plain `YYYY-MM-DD` days, both ends included, read in the `timezone` sent.
  Criteo's example sends ISO instants; if it refuses plain days, the request body changes.
- **The advertiser list** at `GET /{version}/advertisers/me` as `data[]` with `id` and
  `attributes.advertiserName` (documented in Criteo's examples).

Each report recording keeps the `request` body it answers, since every report posts to the same
URL; the contract test matches on it. Days with nothing are left out, and the advertiser has no data
before 2026-10-20, so the backfill reads empty answers. Deliberate oddity: campaign `200003` and ad
set `300004` have blank names (named by their ids).

`recordings.json` was written by a throwaway script from the requests the connector makes for the
contract harness's windows (today 2026-12-07). The token only ever goes in the `Authorization`
header, never a URL.

**Before release, re-record every file here from a real advertiser**, strip tokens, ids and names,
and check the connector still passes. The JSON report's shape is the part most likely to differ.

The `marketing-solutions/ad-sets/search` exchange (ADR 0053's `settings_snapshot`) is made up from
the Marketing Solutions ad set reference. A real recording must confirm that each ad set comes as
`data[]` with `id` and `attributes.campaignId`, `attributes.schedule.activationStatus` (`on` or
`off`) and `attributes.bidding.costController`, and whether the search pages.
