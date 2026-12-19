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

| Stream                    | Grain    | Key                                           | Notes                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------- | -------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_insights_daily` | day      | `campaignId`                                  | Impressions, clicks (all) and spend, with the campaign's name and objective.                                                                                                                                                                                                                                                                                                                    |
| `campaign_actions_daily`  | day      | `campaignId`, `actionType`                    | Every action type's count and value, under each ad set's attribution setting. The warehouse decides which types count as purchases or leads.                                                                                                                                                                                                                                                    |
| `ad_set_insights_daily`   | day      | `campaignId`, `adSetId`                       | Re-cut of the campaign insights by ad set, with its name.                                                                                                                                                                                                                                                                                                                                       |
| `ad_insights_daily`       | day      | `campaignId`, `adSetId`, `adId`               | Re-cut by ad, with its name, and its status, format and landing page from the `ads` edge (`?ids=`, 50 ads a call).                                                                                                                                                                                                                                                                              |
| `device_insights_daily`   | day      | `campaignId`, `device`                        | Re-cut by `impression_device`, summed into MOBILE, TABLET, DESKTOP and OTHER.                                                                                                                                                                                                                                                                                                                   |
| `ad_actions_daily`        | day      | `campaignId`, `adSetId`, `adId`, `actionType` | Re-cut of the campaign actions by ad.                                                                                                                                                                                                                                                                                                                                                           |
| `device_actions_daily`    | day      | `campaignId`, `device`, `actionType`          | Re-cut of the campaign actions by device.                                                                                                                                                                                                                                                                                                                                                       |
| `reach_weekly`            | week     | `campaignId`                                  | Reach and impressions per Monday-to-Sunday week, per campaign and (`campaignId` empty) for the account. Once a day, the last 14 days.                                                                                                                                                                                                                                                           |
| `reach_monthly`           | month    | `campaignId`                                  | The same per calendar month. Once a day, the last 62 days.                                                                                                                                                                                                                                                                                                                                      |
| `change_events`           | record   | `eventId`                                     | The ad account's activities (ADR 0053), restated by `eventId` (time, type and object; Meta gives none). Kind of change from `event_type`; plain old and new values from `extra_data`, never an audience's. Every 6 hours, the last 7 days; backfills 90. Never `actor_id` or `actor_name`. A refusal for want of a permission lands nothing and leaves `{"denied":["ads_read"]}` in the cursor. |
| `settings_snapshot`       | snapshot | `level`, `objectId`                           | Each campaign's and ad set's status, daily budget (from the currency's smallest unit) and bid strategy, today. The warehouse compares a day's with the one before only while `change_events` can't read the log.                                                                                                                                                                                |

The campaign streams re-read the last 28 days once a day, and the last 3 days on the runs in
between, because Meta keeps attributing conversions to past days. The detail streams (ADR 0035)
run every 6 hours (`everyHours`), each time over the whole 28 days: four Insights reports a day
each, plus the creatives calls: one per 50 ads that delivered, so an account with 2,000 live
ads makes about 40 a pass. The device streams confirm an empty answer with an async report job:
since August 2026 Meta may answer the `impression_device` breakdown with nothing on a
synchronous read for an account that hasn't opted in, and an empty window would delete its rows.

Every level carries the video counts: `videoViews` is the `video_view` action (3-second plays),
then 2-second continuous plays, ThruPlays and the four quartiles, each from the `video_view` entry
of its field. A row with no video field and no `video_view` action served no video, and its
counts are left out (null in the warehouse), never 0. A landing page is kept without its query
string or fragment, with a lowercase host. Creatives are looked up by id (`?ids=`); Meta refuses
the whole call when one id is gone, so a refused batch is halved until the bad id is alone, and
that ad has no format or landing page. Only a throttle or an outage fails the read.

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
