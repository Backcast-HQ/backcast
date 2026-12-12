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

| Stream                   | Grain | Key                        | Notes                                                                                                                                                                      |
| ------------------------ | ----- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`  | day   | `campaignId`               | Spend, impressions, clicks and landing page clicks, with the campaign's name, objective and group, plus likes, comments, shares, follows, video views and engagements.     |
| `campaign_actions_daily` | day   | `campaignId`, `actionType` | `external_website_conversions` (Insight Tag conversions, valued by `conversionValueInLocalCurrency`) and `one_click_leads` (Lead Gen Form submissions). Zero rows dropped. |
| `reach_weekly`           | week  | `campaignId`               | `approximateMemberReach` and impressions per Monday-to-Sunday week in UTC, per campaign and (`campaignId` empty) for the account. Once a day, the last 14 days.            |
| `reach_monthly`          | month | `campaignId`               | The same per calendar month. Once a day, the last 62 days.                                                                                                                 |

Both read `adAnalytics` with `pivot=CAMPAIGN` and `timeGranularity=DAILY`, in spans of at most 31
days. adAnalytics answers at most 15,000 elements and doesn't page, so a span that comes back at the
cap is split in half and asked again; a single day at the cap fails the run rather than store part
of it. Campaign names, objectives and groups come from `adCampaigns` and `adCampaignGroups`
(`q=search` naming every status, 500 a page, paged by `pageToken`), because analytics returns only each campaign's URN.

LinkedIn reports days in UTC, whatever the account's own time zone, so both streams are UTC. Both
re-read the last 90 days once a day (LinkedIn's longest conversion window) and the last 7 between.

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
