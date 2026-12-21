# Reddit Ads fixtures

These responses are **built from Reddit's Ads API (v3) shapes as public connector code documents
them**, not recorded from a live ad account: none was available when the connector was written,
and Reddit's own reference couldn't be read at the time. Every id, name and number is made up
(`Demo Campaign 1`, ad account `a2_demo0001`).

Assumed shapes, each to be checked against a real account:

- The ad account at `GET /ad_accounts/{id}` as `data` with `currency` and `time_zone_id`, and the
  user at `GET /me` as `data.id`.
- The campaign, ad group and ad lists as `data[]` (`campaign_id` on an ad group, `ad_group_id` on
  an ad), paged by `pagination.next_url`.
- Every report as `POST /ad_accounts/{id}/reports` with `breakdowns: ["date", "<level>_id"]`,
  answered by `data.metrics[]`, one row per entity and day, with lower-case field names: `spend`
  in micro-currency, conversion counts split into `conversion_<event>_clicks` and `_views`, and
  `conversion_<event>_total_value` in cents.
- The bounds sent as UTC instants on the hour, with `time_zone_id` naming the days.

Each report recording keeps the `request` body it answers, since every report posts to the same
URL; the contract test matches on it. Days with nothing are left out, and the account has no data
before 2026-10-20, so the backfill reads empty answers. Deliberate oddities: campaign `c_demo0003`
has data but isn't in the list (it's named by its id), ad group `g_demo0009` and ad `ad_demo0009`
aren't listed (left out of the detail), and ad `ad_demo0002` has a blank name.

`recordings.json` was written by a throwaway script from the requests the connector makes for the
contract harness's windows (today 2026-12-07). The token only ever goes in the `Authorization`
header, never a URL.

**Before release, re-record every file here from a real ad account**, strip tokens, ids and names,
and check the connector still passes. The report row shape and the value scaling are the parts
most likely to differ.

The `configured_status`, `goal_type`, `goal_value` and `bid_strategy` fields on `/campaigns` and
`/ad_groups` (ADR 0053's `settings_snapshot`) are made up from the Ads API v3 reference. A real
recording must confirm that `goal_value` comes in micro-units of the account's currency, that
`goal_type` `DAILY_SPEND` marks a daily budget (on a campaign only under campaign budget
optimization), and that `bid_strategy` is named on every ad group.
