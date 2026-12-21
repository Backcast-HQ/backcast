# LinkedIn Ads connector

Reads daily campaign performance, website conversions and Lead Gen Form leads from LinkedIn's
Marketing API (`/rest`, version 202610), per day in UTC and in the ad account's currency.

## Connecting

A login is a LinkedIn app's client ID and secret with a member's refresh token, granted the
`r_ads`, `r_ads_reporting` and `r_basicprofile` scopes. Access tokens last 60 days and are
refreshed before they run out; the refresh token lasts a year from sign-in, after which the member
signs in again. The token is always sent in the `Authorization` header, never in a URL. The login's
identity is the member's id, from `/v2/me`.

A connection's config is the `adAccountId`. Listing reads `adAccountUsers?q=authenticatedUser`,
every ad account the member has any Campaign Manager role on, then each account's name and
currency.

Every call carries `LinkedIn-Version: 202610`. LinkedIn retires each version about a year after
release, and a retired one fails every call with 426: bump it before then.

## Streams

| Stream                   | Grain    | Key                                      | Notes                                                                                                                                                                                                                                                                     |
| ------------------------ | -------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`  | day      | `campaignId`                             | Spend, impressions, clicks and landing page clicks, with the campaign's name, objective and group, plus likes, comments, shares, follows, video views and engagements.                                                                                                    |
| `campaign_actions_daily` | day      | `campaignId`, `actionType`               | `external_website_conversions` (Insight Tag conversions, valued by `conversionValueInLocalCurrency`) and `one_click_leads` (Lead Gen Form submissions). Zero rows dropped.                                                                                                |
| `creative_report_daily`  | day      | `campaignId`, `creativeId`               | Re-cut of `campaign_report_daily`: spend, impressions, clicks, video views and quartiles per creative, with its name, format, status and landing page. Every 6 hours.                                                                                                     |
| `creative_actions_daily` | day      | `campaignId`, `creativeId`, `actionType` | Re-cut of `campaign_actions_daily` per creative. Every 6 hours.                                                                                                                                                                                                           |
| `reach_weekly`           | week     | `campaignId`                             | `approximateMemberReach` and impressions per Monday-to-Sunday week in UTC, per campaign and (`campaignId` empty) for the account. Once a day, the last 14 days.                                                                                                           |
| `reach_monthly`          | month    | `campaignId`                             | The same per calendar month. Once a day, the last 62 days.                                                                                                                                                                                                                |
| `settings_snapshot`      | snapshot | `level`, `objectId`                      | Each campaign's `status` and `dailyBudget` (in the currency it names; none for a `totalBudget` only), from the `adCampaigns` search every status, today, every 6 hours (ADR 0053). No ad group level and no bid type. The warehouse compares a day's with the one before. |

Both read `adAnalytics` with `pivot=CAMPAIGN` and `timeGranularity=DAILY`, in spans of at most 31
days. adAnalytics answers at most 15,000 elements and doesn't page, so a span that comes back at the
cap is split in half and asked again; a single day at the cap fails the run rather than store part
of it. Campaign names, objectives and groups come from `adCampaigns` and `adCampaignGroups`
(`q=search` naming every status, 500 a page, paged by `pageToken`), because analytics returns only each campaign's URN.

LinkedIn reports days in UTC, whatever the account's own time zone, so both streams are UTC. Both
re-read the last 90 days once a day (LinkedIn's longest conversion window) and the last 7 between.

The creative streams use the statistics finder, `q=statistics&pivots=List(CAMPAIGN,CREATIVE)`, so
each element names its campaign and creative; each pivot value is read by its URN type, as the order
isn't documented. They ask a week at a time, so creatives times days stays under the cap, and split
a full answer the same way. Names, statuses and landing pages come from
`adAccounts/{id}/creatives?q=criteria` (every intended status, 100 a page). The format is read off
the creative's content (`textAd`, `spotlight`, `videoAd`), else off its campaign's `format`
(`STANDARD_UPDATE` is a single image, `SINGLE_VIDEO` a video, `CAROUSEL` a carousel, anything else
OTHER). The landing page is the content's own, without query string or fragment. For a creative
still without one (a sponsored post keeps its link on the post), the creative stream reads the
creative's `metadata` (`GET adAccounts/{id}/creatives/{urn}?fields=id,metadata`, API 202610 on,
single-creative reads only, `r_ads`), whose `landingPage` and `adFormat` are the post's own and win
over the finder's. At most 300 a run, by impressions in the window; a refused or missing creative
keeps what it has, and a 429 ends the reads for that run without failing it. The warehouse keeps a
known landing page when a run has none, so a large account fills in over a few runs. The campaign report and creatives also ask for `videoFirstQuartileCompletions`,
`videoMidpointCompletions`, `videoThirdQuartileCompletions` and `videoCompletions`.

Ratios (CTR, CPC, CPM) are never requested: they can't be summed over days. Reach
(`approximateMemberReach`) is read only by the reach streams, one request per period and level
(`pivot=CAMPAIGN`, `pivot=ACCOUNT`) with `timeGranularity=ALL` over the period, the current one to
date. With `ALL`, LinkedIn rounds a range that starts outside its six months of daily data out to
whole months; an element whose `dateRange` isn't the period asked for is left out, so an old week
is never stored with its month's reach.

## Errors

429 is a rate limit, 401 a token that needs a new login, 403 no role on the account, 5xx and 408
transient, and anything else (426 for a retired version, 400 for a bad query) permanent. A refused
refresh token (LinkedIn's 400 `invalid_request`, or `invalid_grant`) asks for a new sign-in.
