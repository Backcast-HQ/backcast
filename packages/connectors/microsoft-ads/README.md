# Microsoft Advertising connector

Reads daily campaign performance, conversions per conversion goal, and the same performance by ad
group, keyword and search term from the Microsoft Advertising API (v13, REST), in the account's
own time zone and currency (ADR 0035).

## Connecting

A login is one Microsoft user's OAuth grant (Microsoft identity platform, `common` tenant) with the
`https://ads.microsoft.com/msads.manage` and `offline_access` scopes. Its credentials hold the
app's client id and secret, the agency's Microsoft Advertising **developer token** (sent as
`DeveloperToken` on every Ads API call), the refresh token and the current access token. Microsoft
rotates the refresh token on every refresh; the refresh hook returns the new one. The login's
identity is the Microsoft Advertising user id (`GetUser`), so signing in again as the same user
updates the one login.

Discovery lists every account the user can reach (`SearchAccounts` by `UserId`), with its parent
customer as `parentId`. A connection's config is the account's `accountId` and its parent
`customerId` (sent as `CustomerId`); a typed account id without a customer reads it from
`GetAccount`. Microsoft's `TimeZoneType` values map to IANA zones in `src/time-zones.ts`.

## Streams

Every stream is a daily report from the Reporting service: `SubmitGenerateReport`, then
`PollGenerateReport` until `Success`, then the zipped CSV it links to (fetched with no headers).
`Success` with no link is a report with no rows.

| Stream                       | Report                       | Key                                                          | Notes                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------- | ---------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_performance_daily` | CampaignPerformanceReport    | `campaignId`                                                 | Impressions, clicks, spend, `ConversionsQualified` and `Revenue` (goals counted in conversions), `AllConversionsQualified` and `AllRevenue` (every goal), view-through conversions (raw only).                                                                                                                                                                                               |
| `conversion_goal_daily`      | ConversionPerformanceReport  | `campaignId`, `goalId`                                       | A re-cut by goal: `conversions` are all conversions; `primaryConversions` the campaign's own. Categories come from Campaign Management's `GetConversionGoalsByIds`; when that's refused, every goal is `DEFAULT`.                                                                                                                                                                            |
| `ad_group_daily`             | AdGroupPerformanceReport     | `campaignId`, `adGroupId`                                    | A re-cut by ad group.                                                                                                                                                                                                                                                                                                                                                                        |
| `keyword_daily`              | KeywordPerformanceReport     | `campaignId`, `adGroupId`, `criterionId`                     | A re-cut by keyword, with its text, `BidMatchType` and status.                                                                                                                                                                                                                                                                                                                               |
| `search_term_daily`          | SearchQueryPerformanceReport | `campaignId`, `adGroupId`, `kind`, `searchTerm`, `matchType` | A capped re-cut by search term and `DeliveredMatchType`: each ad group's day keeps its top 200 by spend and by impressions, the rest folded into `(other)`.                                                                                                                                                                                                                                  |
| `settings_snapshot`          | Campaign Management          | `level`, `objectId`                                          | Each campaign's `Status` and `DailyBudget` (its `BudgetType` is always a daily one), from `Campaigns/QueryByAccountId` (every campaign type), and each ad group's `Status` and `BiddingScheme.Type`, from `AdGroups/QueryByCampaignId`, one call per campaign, none for Performance Max (asset groups). Today, every 6 hours (ADR 0053); the warehouse compares a day's with the one before. |

Every stream re-reads the last 30 days (Microsoft's default conversion window). Campaign totals
and goals run every sync; ad groups and keywords every 6 hours; search terms every 24 hours, a week
per report, back 13 months. Rows Microsoft splits for one key are summed.

## Errors

Sorted by the fault body's codes (Microsoft documents no HTTP status per code): 105, 108 and 109
ask for a reconnect; 106, 120 and 1001 are access denied, so the sync tries the next login; 117
(calls a minute) waits 60 seconds and 207 (too many reports at once) 30; 0 and 5xx retry; the rest
are permanent. A report that ends in `Error`, a download that fails (the link lives five minutes)
or a report not ready in 15 minutes is retried. A report missing an asked-for column is a
permanent error: its format changed.
