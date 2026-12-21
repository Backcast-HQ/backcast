# Google Ads connector

Reads daily campaign performance, conversions per conversion action, the same performance by ad
group (and Performance Max asset group), ad, device, keyword and search term, and search
impression share from the Google Ads API (REST, v26), in the account's own time zone and currency
(ADR 0035).

## Connecting

A login is one Google user's OAuth grant with the `https://www.googleapis.com/auth/adwords` and
`openid` scopes. Its credentials hold the OAuth client id and secret, the refresh token, the
and the current access token. No developer token: Google retired them on 2026-09-09, and the
connector never sends one, even from a login saved with one. API access belongs to the Google
Cloud project that owns the OAuth client, at that project's access level: Test (test accounts
only), Explorer, Basic or Standard ([access levels](https://developers.google.com/google-ads/api/docs/api-policy/access-levels)).
Access tokens refresh automatically.
The login's identity is the Google account id, so adding the same Google user twice updates the
one login.

Discovery lists every non-manager account the login reaches, directly or under a manager. A
connection's config is the account's 10-digit `customerId` and, for an account reached through a
manager, that manager as `loginCustomerId`. When `loginCustomerId` is left out and Google refuses
the account itself, the connector tries each customer the login was granted directly, and keeps
the manager that works for the rest of the process.

## Streams

| Stream                       | Grain | Key                                                          | Notes                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | ----- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_performance_daily` | day   | `campaignId`                                                 | Impressions, clicks, cost (micros) and primary conversions with their value, matching the Google Ads UI.                                                                                                                                                                                                                                                                    |
| `conversion_action_daily`    | day   | `campaignId`, `conversionActionId`                           | A re-cut of the campaign rows by conversion action. `conversions` include secondary actions; `primaryConversions` are the campaign's own conversions split by action. Never summed with totals.                                                                                                                                                                             |
| `ad_group_daily`             | day   | `campaignId`, `adGroupId`                                    | A re-cut of the campaign rows by ad group, and by asset group (`adGroupType` `ASSET_GROUP`) for Performance Max. Asset groups have no video counts.                                                                                                                                                                                                                         |
| `ad_daily`                   | day   | `campaignId`, `adGroupId`, `adId`                            | A re-cut by ad, with its name (else first headline, else type and id), type and first final URL without query string or fragment.                                                                                                                                                                                                                                           |
| `device_daily`               | day   | `campaignId`, `device`                                       | A re-cut by `segments.device`; Google's `UNKNOWN` and `UNSPECIFIED` are summed into `OTHER`.                                                                                                                                                                                                                                                                                |
| `keyword_daily`              | day   | `campaignId`, `adGroupId`, `criterionId`                     | A re-cut by keyword criterion (`keyword_view`), with its text, match type and status.                                                                                                                                                                                                                                                                                       |
| `search_term_daily`          | day   | `campaignId`, `adGroupId`, `kind`, `searchTerm`, `matchType` | A capped re-cut by search term (`search_term_view`) and `segments.search_term_match_type`, plus Performance Max's from `campaign_search_term_view` with an empty `adGroupId` and match type `PERFORMANCE_MAX`. Each ad group's day keeps its top 200 terms by cost and by impressions and folds the rest into one `kind: "other"` row, `(other)`, with an empty match type. |
| `ad_group_action_daily`      | day   | `campaignId`, `adGroupId`, `conversionActionId`              | `conversion_action_daily` by ad group.                                                                                                                                                                                                                                                                                                                                      |
| `search_share_daily`         | day   | `campaignId`, `adGroupId`                                    | Search impression share and the shares lost to budget and rank, Google Search network only, per campaign (empty `adGroupId`) and per ad group. Not a re-cut: its impressions are a subset of the totals'. Rows Google reports no share for are left out.                                                                                                                    |

Every stream re-reads the last 30 days, because Google keeps revising conversions that long. The
campaign streams run on every sync; the detail streams set `everyHours: 6`, except
`search_term_daily`, which runs every 24 hours, reads in 7-day requests and backfills 13 months.
An empty `adGroupId` stands for "no ad group", since a raw key can't be null; the warehouse stores
null.

Video counts and engagements come back as 0 on campaign types that can't serve video. The
connector lands them as Google sent them, with each row's `channelType`, and the warehouse mapping
keeps them only for Video, Demand Gen, Display and Performance Max. Quartiles are landed as
Google's rates (shares of impressions); the mapping stores rate times impressions. A rate just
past 0 or 1 is held to it, so one slip in Google's estimate can't fail the campaign read.

`wh.ads` is keyed by ad id. An ad Google shares between ad groups keeps its facts per ad group in
`wh.ad_daily`, but its names row holds the last ad group it was read under: join facts to their
ad group through `wh.ad_daily`, never `wh.ads.ad_group_id`. A final URL an ad later loses stays on
its names row, as every name does when the platform leaves it out.

| Stream          | Grain | Key          | Notes                                                                                           |
| --------------- | ----- | ------------ | ----------------------------------------------------------------------------------------------- |
| `reach_weekly`  | week  | `campaignId` | `metrics.unique_users` and impressions per Monday-to-Sunday week. Once a day, the last 14 days. |
| `reach_monthly` | month | `campaignId` | The same per calendar month. Once a day, the last 62 days.                                      |

One query per period, filtering on `segments.date` without selecting it, so each campaign is one
row over the period (unique users can't be summed from days; Google allows them over at most 92
days). Only `DISPLAY`, `VIDEO`, `DEMAND_GEN` (and `DISCOVERY`) and `MULTI_CHANNEL` campaigns keep a
row: Google measures people on no other type, and a missing count is no data, not 0. There is no
account row: Google gives no deduplicated reach for a whole account.

| Stream              | Grain    | Key                 | Notes                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | -------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `change_events`     | record   | `eventId`           | The account's `change_event` log (ADR 0053), restated by `eventId`: one row per change and kind (status, budget, bid, targeting, creative, schedule, name, other), with old and new values for statuses, names, budgets and bids. Every 6 hours, the last 7 days; backfills 29 (Google keeps 30). Never `user_email`.                                  |
| `settings_snapshot` | snapshot | `level`, `objectId` | Each campaign's `status`, daily budget (`campaign_budget.amount_micros` when its `period` is `DAILY`, in the account's currency), and each ad group's `status` (no bid type: its bidding is its campaign's), today, every 6 hours. Removed ones too. The warehouse compares a day's with the one before only while `change_events` can't read the log. |

A change log the login can't read (`AccessDeniedError`) lands nothing and leaves
`{"denied":["change_event"]}` in the stream's cursor (`changeLogAccess`), and the query API warns
`change_log_unavailable` on that connection's campaign changes, with `fallback: snapshot`: its
`settings_snapshot` is compared instead, so a connection never gets both.

## Errors

- A login Google no longer accepts (revoked, expired grant) asks for a reconnect.
- An account the login can't open, directly or through a manager, is access denied: the sync moves
  to the connection's next login.
- A canceled account fails the stream without retrying.
- A Cloud project with only Test access (`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`) fails with
  `CloudProjectNotApprovedError`, a permanent error whose message says the project needs Explorer,
  Basic or Standard access and links Google's access levels page. Discovery and `check` report it
  instead of skipping accounts or trying managers.
- A burst rate limit waits Google's retry delay; the Cloud project's spent daily operations park
  the stream until they refill.
