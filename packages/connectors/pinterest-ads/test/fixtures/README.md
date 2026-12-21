# Pinterest Ads fixtures

These responses are **built by hand from Pinterest's API v5 reference** (its published OpenAPI
description, 5.32.0), not recorded from a live ad account: none was available when the connector
was written. Every id, name and number is made up (`Demo Campaign 1`, ad account `549700000001`,
user `1000000000000001`).

They follow the documented shapes: the ad account (`id`, `name`, `currency`, `time_zone`), the user
account (`id`, `username`), the ad account list in two pages joined by `bookmark`, and for every
report a `POST /ad_accounts/{id}/reports` answered with a `token`, a `GET` of that token answered
`FINISHED` with a signed `url`, and the file at that URL. The file is JSON grouped by entity id,
`{"<id>": [{ "DATE": "YYYY-MM-DD", "CAMPAIGN_ID": ..., ... }]}`, ids as numbers (one as text),
money in micro-units. The third campaign's name is blank, as for an archived campaign, and one ad
group has no `CAMPAIGN_ID`.

Every report is a POST to the same URL, told apart only by its JSON body, so each POST recording
carries the `requestBody` it answers and the tests replay through `../replay.ts`, which matches
that body as well as the method and URL.

`recordings.json` was written by a throwaway script from the requests the connector makes for the
contract harness's windows (today 2026-12-07), so the URLs and bodies match what the connector
asks for. Tokens only ever go in the `Authorization` header, never a URL, and never to the report
file's link.

**Before release, re-record every file here from a real development ad account**, strip tokens,
ids and names, and check the connector still passes. The grouped-by-id file shape in particular is
the one part the reference doesn't spell out.

The `/campaigns` and `/ad_groups` exchanges (ADR 0053's `settings_snapshot`) are made up from
the API v5 reference. A real recording must confirm that `daily_spend_cap` and
`budget_in_micro_currency` come as whole micro-units of the account's currency, that a campaign
under budget optimization keeps its daily budget in `daily_spend_cap` (and its ad groups say
`CBO_ADGROUP`), and that `bid_strategy_type` is filled for every ad group.
