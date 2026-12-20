# TikTok Ads connector

Reads daily campaign performance and the conversions it drove from TikTok's Business API (v1.3),
in the advertiser's own time zone and currency.

## Connecting

A login is a Marketing API access token with the TikTok app's id and secret. TikTok's tokens don't
expire, so there is no refresh. The token is always sent in the `Access-Token` header, never in a
URL. The app id and secret go only to `oauth2/advertiser/get`, which lists the advertisers the
token's user was given (directly or through a Business Center) and takes them as query parameters.
The login's identity is the TikTok user's `core_user_id`.

A connection's config is the `advertiserId`. Its zone is the advertiser's `display_timezone`
(falling back to its `Etc/GMT` offset zone), and its currency the advertiser's.

## Streams

| Stream                   | Grain    | Key                                             | Notes                                                                                                                                                                                                                                                |
| ------------------------ | -------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`  | day      | `campaignId`                                    | Impressions, clicks and spend, with the campaign's name and objective, plus video plays, 2s, 6s and 100% watches, likes, comments, shares and follows.                                                                                               |
| `campaign_actions_daily` | day      | `campaignId`, `actionType`                      | `complete_payment` (website purchases, valued by `total_complete_payment_rate`) and `conversion` (each ad group's optimization event). Zero rows dropped.                                                                                            |
| `ad_group_report_daily`  | day      | `campaignId`, `adGroupId`                       | Re-cut of the campaign report at `AUCTION_ADGROUP`, with `adgroup_name`.                                                                                                                                                                             |
| `ad_report_daily`        | day      | `campaignId`, `adGroupId`, `adId`               | Re-cut at `AUCTION_AD`, with `ad_name`, and `ad_format`, `landing_page_url` and `operation_status` from `ad/get` (100 ids a call, `primary_status` `STATUS_ALL` so deleted ads are found).                                                           |
| `ad_actions_daily`       | day      | `campaignId`, `adGroupId`, `adId`, `actionType` | Re-cut of the campaign actions at `AUCTION_AD`.                                                                                                                                                                                                      |
| `reach_weekly`           | week     | `campaignId`                                    | Reach and impressions per Monday-to-Sunday week, per campaign and (`campaignId` empty) for the advertiser. Once a day, the last 14 days.                                                                                                             |
| `reach_monthly`          | month    | `campaignId`                                    | The same per calendar month. Once a day, the last 62 days.                                                                                                                                                                                           |
| `settings_snapshot`      | snapshot | `level`, `objectId`                             | Each campaign's and ad group's `operation_status`, daily budget (`BUDGET_MODE_DAY` only) and ad group `bid_type`, today, every 6 hours (ADR 0053). The warehouse compares a day's with the one before: TikTok has no change log the connector reads. |

All read `report/integrated/get`, the campaign streams at `AUCTION_CAMPAIGN` level keyed by
`campaign_id` and `stat_time_day` (the detail streams by `adgroup_id` or `ad_id`, with the ids
above as attribute metrics), paging through `page_info.total_page`, in spans of at most 30 days (TikTok's cap).
The campaign streams re-read the last 28 days every run, TikTok's longest click attribution
window; the detail streams (ADR 0035) do so every 6 hours (`everyHours`). Every level reads video
plays and the 2s, 6s, 25%, 50%, 75% and 100% watch counts. A landing page is kept without its
query string or fragment, with a lowercase host; an ad `ad/get` doesn't return has no format or
landing page. Video metrics TikTok answers with "-" are left out, and the warehouse keeps an image or carousel ad's
video null even where TikTok sends 0. A row whose `campaign_id` or `adgroup_id` TikTok can't
resolve is left out and logged (`unfiled`). The stored status is `secondary_status` (which shows a
deleted ad), else `operation_status`; the landing page is `landing_page_url`, else the first of
`landing_page_urls`. Smart+ ads may not be returned by `ad/get`.

Ratios (`ctr`, `cpc`, `cpm`, `cost_per_conversion`, `complete_payment_roas`), averages
(`value_per_complete_payment`) are never requested: they can't be summed over days. Reach is read
by the reach streams only, one report per period (week or month, the current one to date) and
level (`AUCTION_CAMPAIGN` by `campaign_id`, `AUCTION_ADVERTISER` by `advertiser_id`) with no day
dimension, so TikTok counts each person once across the period.

## Errors

TikTok answers HTTP 200 and puts the outcome in the body's `code`. Every non-zero code throws, so a
throttled page is never read as an empty one: 40100 is a rate limit, 401xx a token that needs a new
login, 40001 no permission on the advertiser, 40200, 40201 and 5xxxx transient, and anything else
permanent.
