# Amazon Ads connector

Reads Sponsored Products performance per day from the Amazon Ads Reporting API v3, in the
advertiser profile's own time zone and currency: campaigns, ad groups, keywords and search terms,
with Amazon's 7-day attributed purchases and sales.

## Connecting

A login is a Login with Amazon client (its ID and secret) and a refresh token granted to it with
the `advertising::campaign_management` and `profile:user_id` scopes, in one of Amazon's three
regions: `NA` (North America, the default), `EU` (Europe) or `FE` (Far East). The refresh token is
traded for an hour's access token at that region's token host. The login's identity is the region
and the Amazon `user_id` from Login with Amazon's profile.

Every call carries the token, the client ID (`Amazon-Advertising-API-ClientId`) and, for a
profile's data, the profile (`Amazon-Advertising-API-Scope`). Discovery lists `/v2/profiles` on
all three hosts (a host that refuses the token is skipped, unless it's the login's own region),
leaving out agency profiles. A connection's config is the `profileId`; its zone is the profile's
`timezone` and its currency the profile's `currencyCode`. The host a profile lives on is found by
asking each in turn and remembered for the process.

## Streams

| Stream                     | Grain    | Key                                                  | Report                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | -------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`    | day      | `campaignId`                                         | `spCampaigns` by `campaign`, every 3 hours                                                                                                                                                                                                                                                                                                                                                   |
| `campaign_actions_daily`   | day      | `campaignId`, `actionType`                           | The same report: `purchases_7d` with `sales7d`                                                                                                                                                                                                                                                                                                                                               |
| `ad_group_report_daily`    | day      | `campaignId`, `adGroupId`                            | `spCampaigns` by `adGroup`, every 12 hours                                                                                                                                                                                                                                                                                                                                                   |
| `keyword_report_daily`     | day      | `campaignId`, `adGroupId`, `keywordId`               | `spTargeting`, keyword types only, every 12 hours                                                                                                                                                                                                                                                                                                                                            |
| `search_term_report_daily` | day      | `campaignId`, `adGroupId`, `searchTerm`, `matchType` | `spSearchTerm`, once a day                                                                                                                                                                                                                                                                                                                                                                   |
| `settings_snapshot`        | snapshot | `level`, `objectId`                                  | Each Sponsored Products campaign's `state` and `budget.budget` when `budgetType` is `DAILY`, from `POST /sp/campaigns/list`, and each ad group's `state`, from `POST /sp/adGroups/list` (v3 media types, `ENABLED` and `PAUSED`, by `nextToken`), today, every 6 hours (ADR 0053). No bid type: an ad group's bidding is its campaign's. The warehouse compares a day's with the one before. |

Each stream re-reads the last 30 days every time it runs (one report, under Amazon's 31-day
ceiling) and backfills 90 days, since Amazon keeps Sponsored Products reports for 95. Every level
reads impressions, clicks, cost, `purchases7d` and `sales7d`; the campaign report also lands
`purchases14d`, `sales14d` and `unitsSoldClicks7d` in raw, which no warehouse column reads yet.
Ratios (`costPerClick`, `clickThroughRate`, `acosClicks7d`, `roasClicks7d`) are never requested.

**Attribution.** Sponsored Products purchases are read at 7 days: the window Amazon's console shows
sellers for these ads, and the shorter one. Vendors see 14 days in Amazon's console; the 14-day pair
is in raw for that reason.

**Reports.** A report is asked for, polled (2 s, then backing off to a minute, for about 10
minutes), and downloaded from its signed S3 link without Amazon's headers, then gunzipped. A run
that gives up waiting fails transiently; the next asks again, and Amazon answers an identical
request with HTTP 425 and the id of the report it's already making, which is picked up. The
campaign and purchases streams ask for the same report and share it the same way. Ids and amounts
are read as text before the JSON is parsed, so an id past 2^53 or an amount never goes through a
float.

**Search terms** are reported per keyword or target they matched; a term that matched two of one
match type in an ad group is summed into one row. Amazon's search term report holds only searches
that got a click, so its impressions add up to less than the campaign's. A term over 1,000
characters is left out and counted.

## Errors

401 is a login that needs renewing, 403 no access to the profile, 429 a rate limit (with
`Retry-After`), 5xx and network failures transient, a failed report or anything else permanent.
Login with Amazon's `invalid_grant` asks for a new login; `invalid_client` is permanent.
