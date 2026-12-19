# TikTok Ads fixtures

These responses are **built by hand from the Business API reference** (v1.3), not recorded from a
live advertiser: none was available when the connector was written. Every id, name and number is
made up (`Demo Campaign 1`, advertiser `7000000000000000001`, user `7100000000000000001`).

They follow the documented shapes: every response is TikTok's envelope, `{ code, message,
request_id, data }`, with `code` 0 for success. Report records carry `dimensions` (`campaign_id`,
`stat_time_day` as `"YYYY-MM-DD 00:00:00"`) and `metrics`, every number a string, and `"-"` where
TikTok can't resolve an attribute (the third campaign's name and objective, as for a deleted
campaign). The newest window's campaign report comes in two pages, to exercise `page_info`.

`recordings.json` was written by a throwaway script from the connector's own requests, so the URLs
match what the connector asks for. The token goes in the `Access-Token` header, never the URL; the
app id and secret appear only on `oauth2/advertiser/get`, which takes them as query parameters.

**Before release, re-record every file here from a real development advertiser**, strip tokens,
ids and names, and check the connector still passes.

The `campaign/get` and `adgroup/get` exchanges (ADR 0053's `settings_snapshot`) are made up from
the Business API reference. A real recording must confirm that `budget` comes as a number in the
advertiser's currency, `budget_mode` names a daily budget `BUDGET_MODE_DAY` (or
`BUDGET_MODE_DYNAMIC_DAILY_BUDGET`), and `operation_status` and `bid_type` are filled for every
campaign and ad group listed.
