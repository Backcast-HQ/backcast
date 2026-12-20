# Pinterest connector (organic)

Reads one Pinterest business profile's organic performance by day from Pinterest's REST API v5, as
ADR 0050 decides. Its own source, apart from Pinterest Ads (`@backcast/connector-pinterest-ads`),
whose client, credentials and token refresh it shares. In beta: built from Pinterest's OpenAPI
description, not yet synced from a real profile.

## Connecting

A login is the workspace's Pinterest app and a grant with `ads:read` and `user_accounts:read`, the
same scopes as Pinterest Ads: every existing grant can list profiles. The login is keyed by the
signed-in user's id. Listing offers the login's own profile, if it's a business account, and the
owner of each ad account the login can read (`GET /user_account?ad_account_id=…`), deduplicated by
profile id; personal profiles aren't offered. A connection's config is the `profileId`, and the
`adAccountId` it's read through when it isn't the login's own (carried as the account's
`parentId` in discovery), passed on every call.

## Streams

| Stream              | Grain    | Reads                                                                          | Lands in                                           |
| ------------------- | -------- | ------------------------------------------------------------------------------ | -------------------------------------------------- |
| `profile_daily`     | day      | `user_account/analytics`, `ORGANIC`, `source=ALL`, `from_claimed_content=BOTH` | `wh.social_account_daily`                          |
| `profile_followers` | snapshot | `user_account`: `follower_count`, `business_name`, `username`                  | `wh.social_account_snapshot`, `wh.social_accounts` |

Days are UTC, re-read over 60 days, a day read once it's over, backfilled 89 days (Pinterest looks
back 90; whether day 90 is accepted is unconfirmed). 90 days a request at most. A day is stored
when its `data_status` is `READY` or `ESTIMATE`; `PROCESSING` and every `BEFORE_…` status are no
row, counted in the log. `IMPRESSION`, `PIN_CLICK`, `OUTBOUND_CLICK`, `SAVE` and `ENGAGEMENT` are
read, and `VIDEO_MRC_VIEW` where a day carries it: no `metric_types` is sent, so a day carries
every metric the account gives. `VIDEO_V50_WATCH_TIME` isn't read until its unit is known.
