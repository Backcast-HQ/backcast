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

| Stream                   | Grain | Key                        | Notes                                                                                                                                                     |
| ------------------------ | ----- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`  | day   | `campaignId`               | Impressions, clicks and spend, with the campaign's name and objective, plus video plays, 2s, 6s and 100% watches, likes, comments, shares and follows.    |
| `campaign_actions_daily` | day   | `campaignId`, `actionType` | `complete_payment` (website purchases, valued by `total_complete_payment_rate`) and `conversion` (each ad group's optimization event). Zero rows dropped. |
| `reach_weekly`           | week  | `campaignId`               | Reach and impressions per Monday-to-Sunday week, per campaign and (`campaignId` empty) for the advertiser. Once a day, the last 14 days.                  |
| `reach_monthly`          | month | `campaignId`               | The same per calendar month. Once a day, the last 62 days.                                                                                                |

The two daily streams read `report/integrated/get` at `AUCTION_CAMPAIGN` level, keyed by `campaign_id` and
`stat_time_day`, paging through `page_info.total_page`, in spans of at most 30 days (TikTok's cap).
Both re-read the last 28 days every run, TikTok's longest click attribution window.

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
