# Google Ads connector

Reads daily campaign performance and conversions per conversion action from the Google Ads API
(REST, v26), in the account's own time zone and currency.

## Connecting

A login is one Google user's OAuth grant with the `https://www.googleapis.com/auth/adwords` and
`openid` scopes. Its credentials hold the OAuth client id and secret, the refresh token, the
current access token, and for logins made before Google retired developer tokens (2026-09-09)
the developer token, still sent though Google ignores it. API access belongs to the OAuth
client's Cloud project. Access tokens refresh automatically.
The login's identity is the Google account id, so adding the same Google user twice updates the
one login.

Discovery lists every non-manager account the login reaches, directly or under a manager. A
connection's config is the account's 10-digit `customerId` and, for an account reached through a
manager, that manager as `loginCustomerId`. When `loginCustomerId` is left out and Google refuses
the account itself, the connector tries each customer the login was granted directly, and keeps
the manager that works for the rest of the process.

## Streams

| Stream                       | Grain | Key                                | Notes                                                                                                                                                                                           |
| ---------------------------- | ----- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_performance_daily` | day   | `campaignId`                       | Impressions, clicks, cost (micros) and primary conversions with their value, matching the Google Ads UI.                                                                                        |
| `conversion_action_daily`    | day   | `campaignId`, `conversionActionId` | A re-cut of the campaign rows by conversion action. `conversions` include secondary actions; `primaryConversions` are the campaign's own conversions split by action. Never summed with totals. |

Both re-read the last 30 days on every run, because Google keeps revising conversions that long.

| Stream          | Grain | Key          | Notes                                                                                           |
| --------------- | ----- | ------------ | ----------------------------------------------------------------------------------------------- |
| `reach_weekly`  | week  | `campaignId` | `metrics.unique_users` and impressions per Monday-to-Sunday week. Once a day, the last 14 days. |
| `reach_monthly` | month | `campaignId` | The same per calendar month. Once a day, the last 62 days.                                      |

One query per period, filtering on `segments.date` without selecting it, so each campaign is one
row over the period (unique users can't be summed from days; Google allows them over at most 92
days). Only `DISPLAY`, `VIDEO`, `DEMAND_GEN` (and `DISCOVERY`) and `MULTI_CHANNEL` campaigns keep a
row: Google measures people on no other type, and a missing count is no data, not 0. There is no
account row: Google gives no deduplicated reach for a whole account.

## Errors

- A login Google no longer accepts (revoked, expired grant) asks for a reconnect.
- An account the login can't open, directly or through a manager, is access denied: the sync moves
  to the connection's next login.
- A canceled account or an unapproved developer token fails the stream without retrying.
- A burst rate limit waits Google's retry delay; a spent daily developer-token quota parks the
  stream until it refills.
