# Snapchat Ads fixtures

These responses are **built from Snap's Marketing API reference**, not recorded from a live ad
account: none was available when the connector was written. Every id, name and number is made up
(`Demo Campaign 1`, ad account `00000000-0000-4000-8000-00000000ad01`).

They follow the documented shapes: the ad account wrapped in `adaccounts[].adaccount` (`currency`,
`timezone`), the member under `me`, the organizations with their `ad_accounts` in two pages joined
by `paging.next_link`, the campaign, ad squad and ad lists (`campaigns[].campaign` and so on), and
for every stats request `timeseries_stats[].timeseries_stat.breakdown_stats.<level>[]`, each entity
with a `timeseries` of days whose `start_time` is the account's local midnight with its offset.
Money is in micro-currency. Days with nothing are left out, as `omit_empty=true` asks, and the
account has no data before 2026-10-20, so the backfill reads empty answers.

Deliberate oddities: campaign `…c0003` has stats but isn't in the campaign list (it's named by its
id), ad squad `…a0009` and ad `…b0009` aren't listed (left out of the detail), and ad `…b0003` has
a blank name.

`recordings.json` was written by a throwaway script from the requests the connector makes for the
contract harness's windows (today 2026-12-07), so the URLs match what it asks for. The token only
ever goes in the `Authorization` header, never a URL.

**Before release, re-record every file here from a real ad account**, strip tokens, ids and names,
and check the connector still passes. The DAY-with-breakdown shape in particular is the one part
the reference has no example of.

The `/campaigns` and `/adsquads` exchanges without `read_deleted_entities` (ADR 0053's
`settings_snapshot`) are made up from the Marketing API reference. A real recording must confirm
that `daily_budget_micro` comes as whole micro-units of the account's currency, is left out of an
ad squad with a lifetime budget, and that `bid_strategy` is filled for every ad squad.
