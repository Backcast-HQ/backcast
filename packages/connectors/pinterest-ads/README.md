# Pinterest Ads connector

Reads daily campaign, ad group and ad performance, and the conversions it drove, from Pinterest's
REST API (v5), in the ad account's own time zone and currency.

## Connecting

A login is a Pinterest app's client ID and secret with a refresh token granted to it under the
`ads:read` and `user_accounts:read` scopes. Access tokens last 30 days; the `refresh()` hook trades
the refresh token for a new one before then, through `POST /v5/oauth/token` with the app's id and
secret in a Basic header. Pinterest's refresh tokens are continuous: each lasts 60 days and is
replaced on every refresh, and the rotated one is kept. A refused refresh token (HTTP 400) asks for
a new sign-in. The token is always sent in the `Authorization` header, never in a URL. The login's
identity is the Pinterest user's `id` from `/v5/user_account`.

The account picker lists `/v5/ad_accounts?include_shared_accounts=true`: every ad account the user
owns or was given through Business Access, paged by `bookmark`. A connection's config is the
`adAccountId`. Its zone is the ad account's `time_zone`, or UTC for an account without one, which
Pinterest reports in UTC; its currency is the account's.

## Streams

| Stream                   | Grain    | Key                                             | Notes                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | -------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`  | day      | `campaignId`                                    | Paid impressions, Pin clicks, spend, outbound clicks, saves and engagements, with the campaign's name and objective.                                                                                                                                                                                                                                                                         |
| `campaign_actions_daily` | day      | `campaignId`, `actionType`                      | `checkout`, `add_to_cart`, `signup` and `lead`, each with its value. Zero rows dropped.                                                                                                                                                                                                                                                                                                      |
| `ad_group_report_daily`  | day      | `campaignId`, `adGroupId`                       | Re-cut of the campaign report at `AD_GROUP` level, with the ad group's name.                                                                                                                                                                                                                                                                                                                 |
| `ad_report_daily`        | day      | `campaignId`, `adGroupId`, `adId`               | Re-cut at `PIN_PROMOTION` level (an ad), with the ad's name; an unnamed ad is "Pinterest ad <id>".                                                                                                                                                                                                                                                                                           |
| `ad_actions_daily`       | day      | `campaignId`, `adGroupId`, `adId`, `actionType` | Re-cut of the campaign actions at `PIN_PROMOTION` level.                                                                                                                                                                                                                                                                                                                                     |
| `settings_snapshot`      | snapshot | `level`, `objectId`                             | Each campaign's `status` and, under campaign budget optimization only, `daily_spend_cap` as its daily budget; each ad group's `status`, `budget_in_micro_currency` when `budget_type` is `DAILY`, and `bid_strategy_type`. From `/campaigns` and `/ad_groups` (active and paused, Pinterest's default), today, every 6 hours (ADR 0053). The warehouse compares a day's with the one before. |

Every stream reads an asynchronous report (`POST /v5/ad_accounts/{id}/reports`), waits for it
(polling its token, backing off from 2 to 30 seconds, for up to 10 minutes), then fetches the JSON
file from the signed link Pinterest gives, without the token. The synchronous analytics endpoints
reach only 90 days back; reports reach 914, so the backfill loads a year. A report spans at most
186 days, Pinterest's cap. Its days are in the ad account's zone (`AD_ACCOUNT_TIME_ZONE`), or UTC
for an account without one.

Each report asks for Ads Manager's default attribution, written out: 30 days after a click, 30
after an engagement, 1 after a view, with conversions dated on the day of the ad action. So the
campaign streams re-read the last 30 days every run; the detail streams (ADR 0035) do so every 6
hours (`everyHours`). A row whose `CAMPAIGN_ID` or `AD_GROUP_ID` the report leaves out is left out
and logged (`unfiled`).

Delivery is paid only (`IMPRESSION_1`, `CLICKTHROUGH_1`, `OUTBOUND_CLICK_1`, `REPIN_1`,
`ENGAGEMENT_1`): earned counts (`_2`) are people re-sharing a promoted Pin, which the spend didn't
buy. Money comes in micro-units of the account's currency (`SPEND_IN_MICRO_DOLLAR`, whatever the
currency) and becomes an exact decimal by moving the point; a stray fraction of a micro is rounded.
Ratios (CTR, CPC, ROAS, CPA) and Pinterest's `TOTAL_CONVERSIONS`, which overlaps the types read,
are never requested. Ids are taken as text, or as a JSON number only while it's still exact.

## Errors

429 is a rate limit (with `Retry-After` when sent), 401 a token that needs a refresh or a new
login, 403 and 404 no Business Access role on the ad account, 408 and 5xx transient, and anything
else permanent. A report Pinterest marks anything but `IN_PROGRESS` or `FINISHED` (failed, expired), one
that doesn't finish in time, and a report link that has lapsed are transient: the retry asks for a
new report.
