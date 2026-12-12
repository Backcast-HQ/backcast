# Meta Ads connector

Reads daily campaign insights and the actions they drove from the Marketing API (Graph API
v26.0), in the ad account's own time zone and currency.

## Connecting

A login is one Meta user's long-lived token, or a system user's token, with `ads_read`. If the
Meta app requires `appsecret_proof`, store the app secret with the token and every call carries the
proof. The token is always sent in the `Authorization` header, never in a URL. The login's identity
is the Meta user id.

Discovery lists every ad account the user reaches, as `act_` ids under their business. A
connection's config is the `adAccountId`.

## Streams

| Stream                    | Grain | Key                        | Notes                                                                                                                                        |
| ------------------------- | ----- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_insights_daily` | day   | `campaignId`               | Impressions, clicks (all) and spend, with the campaign's name and objective.                                                                 |
| `campaign_actions_daily`  | day   | `campaignId`, `actionType` | Every action type's count and value, under each ad set's attribution setting. The warehouse decides which types count as purchases or leads. |
| `reach_weekly`            | week  | `campaignId`               | Reach and impressions per Monday-to-Sunday week, per campaign and (`campaignId` empty) for the account. Once a day, the last 14 days.        |
| `reach_monthly`           | month | `campaignId`               | The same per calendar month. Once a day, the last 62 days.                                                                                   |

The two daily streams re-read the last 28 days once a day, and the last 3 days on the runs in
between, because Meta keeps attributing conversions to past days.

The reach streams ask Insights for `reach,impressions` at `level=campaign` and `level=account`
with `time_increment=7` (weeks, from a Monday, as the SDK starts each window on one) or
`time_increment=monthly`. The last period in a window holds reach to date. A record that doesn't
start on its period's first day fails the read rather than store a number that isn't that period's.

## Rate limits

Meta blocks the whole app for up to an hour when any budget reaches 100%. The connector reports the
app, ad account, business use case and Insights throttle headers on every response. Once any of
them reaches 85%, no request on that budget starts, in any read in the process, until Meta's regain
time has passed (five minutes if it gives none). A wait longer than five minutes parks the stream
until then. Throttle codes 4, 32, 613 and 80000 to 80014 wait;
code 17 (the user's own limit) moves the sync to the connection's next login.

When Meta says a page asks for too much data, the page size halves down to 25 rows, and past that
the report runs as an async job.
