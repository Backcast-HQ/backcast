# Reddit Ads connector

Reads daily campaign, ad group and ad performance, and the conversions it drove, from Reddit's Ads
API (v3), in the ad account's own time zone and currency.

## Connecting

A login is a Reddit app's client ID and secret with a refresh token granted to it under the
`adsread` scope, from a sign-in with `duration=permanent`. The `refresh()` hook trades the refresh
token for a new access token through `POST https://www.reddit.com/api/v1/access_token`, with the
app's ID and secret as HTTP Basic credentials, and keeps a replaced refresh token if Reddit sends
one. A refused refresh token (HTTP 400, or `invalid_grant`) asks for a new sign-in. Every call
sends the token in the `Authorization` header, never in a URL, and names Backcast in its
`User-Agent`, as Reddit asks. The login's identity is the user's `id` from `/api/v3/me`.

The account picker lists every ad account of every business the user belongs to
(`/me/businesses`, then `/businesses/{id}/ad_accounts`), paged by `pagination.next_url`, which is
followed only on Reddit's Ads API host. A connection's config is the `adAccountId`. Its zone is the
ad account's `time_zone_id` and its currency the account's.

## Streams

| Stream                   | Grain    | Key                                             | Notes                                                                                                                                                                                                                                                                                               |
| ------------------------ | -------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`  | day      | `campaignId`                                    | Impressions, clicks and spend, with the campaign's name and objective.                                                                                                                                                                                                                              |
| `campaign_actions_daily` | day      | `campaignId`, `actionType`                      | `purchase`, `add_to_cart` and `sign_up`, each with its value. Zeros dropped.                                                                                                                                                                                                                        |
| `ad_group_report_daily`  | day      | `campaignId`, `adGroupId`                       | Re-cut of the campaign report by ad group, with its name.                                                                                                                                                                                                                                           |
| `ad_report_daily`        | day      | `campaignId`, `adGroupId`, `adId`               | Re-cut by ad, with its name; an unnamed ad is "Reddit ad <id>".                                                                                                                                                                                                                                     |
| `ad_actions_daily`       | day      | `campaignId`, `adGroupId`, `adId`, `actionType` | Re-cut of the campaign actions by ad.                                                                                                                                                                                                                                                               |
| `settings_snapshot`      | snapshot | `level`, `objectId`                             | Each campaign's and ad group's `configured_status` and `goal_value` (micro-units) as a daily budget when `goal_type` is `DAILY_SPEND`, and each ad group's `bid_strategy`, from `/campaigns` and `/ad_groups`, today, every 6 hours (ADR 0053). The warehouse compares a day's with the one before. |

Every stream posts to `/api/v3/ad_accounts/{id}/reports` with `breakdowns` of `date` and the
level's id, and `time_zone_id` set to the account's zone. A request spans at most 31 days, its
bounds the account's local midnights sent as UTC instants on the hour (Reddit refuses minutes; a
zone with a half-hour offset rounds down), the end exclusive. A report's next page gets the same
body, at the `next_url` Reddit gives, followed only on Reddit's Ads API host.

Reports carry only ids, so each stream also reads the account's campaign list (and the ad group and
ad lists below the campaign) for names and parents. A campaign no longer listed is named "Reddit
campaign <id>"; an ad group or ad the lists can't place under a campaign is left out of the re-cut
and logged as `unfiled` (ADR 0035).

Reddit splits each conversion by click-through and view-through, with one value for both. Each
action is Ads Manager's total of the two, with that value, in Reddit's default attribution. The
last 28 days are re-read every run; the detail streams do so every 6 hours.

Spend is micro-currency and conversion values are cents, each moved to an exact decimal; counts
must be whole.

## Fixtures

Built from documented shapes, not recorded: see `test/fixtures/README.md`. Re-record them from a
real ad account before release.
