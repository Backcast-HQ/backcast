# TikTok connector (organic)

Reads one TikTok account's organic performance by day from TikTok's Accounts API, part of TikTok
API for Business (`business-api.tiktok.com/open_api/v1.3`), as ADR 0050 decides. Its own source,
apart from TikTok Ads (`@backcast/connector-tiktok-ads`), whose client it calls through: the same
host, version, envelope and error codes. In beta: built from TikTok's reference, not yet synced
from a real account.

## Connecting

A login is the workspace's TikTok app (the same app TikTok Ads uses, with the "TikTok Accounts"
permission on) and the account holder's grant: a one-day access token and a one-year refresh
token from `/tt_user/oauth2/token/`, with the account's `open_id`. The login is keyed by that
`open_id`, and lists exactly one account, its own. A connection's config is the `businessId`, the
same `open_id`, which every call passes as `business_id`. Scopes: `user.info.basic`,
`user.info.username`, `user.info.stats`, `user.insights`, `user.account.type` and `video.list`
(`ACCOUNT_SCOPES`). `exchangeAuthCode` and `refreshAccessToken` are exported for the web app's
sign-in.

## Streams

| Stream              | Grain | Reads                                                             | Lands in                                           |
| ------------------- | ----- | ----------------------------------------------------------------- | -------------------------------------------------- |
| `account_daily`     | day   | `/business/get/` daily `metrics`, and `/business/video/list/`     | `wh.social_account_daily`, `wh.social_posts`       |
| `account_followers` | day   | `/business/get/` daily `followers_count`, and the lifetime levels | `wh.social_account_snapshot`, `wh.social_accounts` |
| `reach_day`         | day   | `/business/get/` daily `unique_video_views`                       | `wh.social_reach` (`day`)                          |

Days are UTC. TikTok looks back 60 days; whether day 60 is accepted is unconfirmed, so the oldest
day asked for is 59 days back (`LOOKBACK_DAYS`). `account_daily` and `reach_day` re-read 58 days
ending yesterday (`account_daily` asks for the day before too, for the follower change);
`account_followers` 59 ending today, today's row carrying the lifetime follower and post counts.
Each stream's backfill is its window: nothing older can be read, and stored days older than the
window are never re-read or deleted.

Tier rules (`tierOf`): Advanced Access or a Verified Business Account writes followers gained and
lost and the reach rows; only a Verified Business Account writes bio link clicks (as
`outboundClicks`). Otherwise those are null, and the net change is the day-to-day change in the
follower total, only between two days TikTok returned. Days TikTok leaves out (before Analytics
was on) are no rows.

Posts: 20 a request, newest first. The first run, and a run a week after the last whole listing,
list every post; others stop at the newest post already listed. The stream's cursor keeps both
(`PostCursor`). Each post rides on its publish day's row, or the newest row if older, for the
names table; with no row to carry them, the cursor isn't advanced. Each post's `share_url` is kept
as given (ADR 0054), null where TikTok gives none; posts listed before then get one at the next
whole listing.
