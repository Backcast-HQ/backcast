# Instagram connector

Reads an Instagram professional account's organic performance by day from Meta's Instagram
insights on the Graph API (v26.0), through the Facebook Page it's linked to, as ADR 0046 decides.
In beta: built from Meta's reference, not yet synced from a real account. Business Login for
Instagram (`graph.instagram.com`) isn't used.

## Connecting

A login is a Meta user token from the same Meta app and sign-in as Meta Ads and Facebook Pages,
keyed by the person's Meta id. A Facebook Pages sign-in saves an Instagram login from the same
grant, so the Page picker offers each Page's linked account in the same step; both stay their own
connections and sources. Listing reads `me/accounts` with each Page's
`instagram_business_account`, so an account is reached through its Page, which becomes its
`parentId`. A connection's config is the `accountId`. Insights are read with the user token. The
Graph client and the Page helpers are Facebook Pages' and Meta Ads' packages'.

## Streams

Every stream is Pacific (provisional, ADR 0046), lags two days and backfills two years.

| Stream             | Meta reads                                                                                                                                  | Lands in                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `account_daily`    | per day: `views,likes,comments,shares,saves,total_interactions` (`total_value`), and `follows_and_unfollows` by `follow_type`, and `/media` | `wh.social_account_daily`, `social_posts` |
| `account_snapshot` | `followers_count`, `media_count`, `username`, `name`                                                                                        | `wh.social_account_snapshot`, today       |
| `reach_day`        | `reach`, `period=day` as a daily series, 30 days a request                                                                                  | `wh.social_reach`, `day`                  |
| `reach_week`       | `reach` as `total_value` over each Monday to Sunday ending in the window, dated on the Sunday                                               | `wh.social_reach`, `week`                 |
| `reach_month`      | `reach` as `total_value` over each calendar month ending in the window, dated on its last day                                               | `wh.social_reach`, `month`                |
| `post_snapshots`   | per media, lifetime: `views,reach,likes,comments,shares,saved,total_interactions`, 50 a request through `?ids=`                             | `wh.social_post_snapshot`, `social_posts` |

`account_daily` re-reads 60 days once a day and the last 3 on every other sync, since a day is two
requests. `since` and `until` are the unix seconds of Pacific midnights. A day Meta reports nothing
for has no row. Follows are `FOLLOWER` and unfollows `NON_FOLLOWER`; with no breakdown (an account
under 100 followers) both are null. Media are filed under the Pacific day they were published:
`REELS` is a reel, `CAROUSEL_ALBUM` a carousel, `VIDEO` a video, anything else an image, and stories
are left out. Captions keep their first 300 characters. Each media item's `permalink` is kept as
given (ADR 0054), null when Meta leaves it out (media flagged for copyright), so the Posts tab can
link the post.

`post_snapshots` (ADR 0052) reads like Facebook Pages' (`snapshotRead` from that package): every 6
hours, the media of the last 90 days due today (a post's first 30 days, then days 60 and 90), and
on a connection's first read every post of the last two years once, at its real age, with the user
token. Without `instagram_manage_insights` the stream lands nothing and says so in its cursor
(`postAccess`); the account's totals keep syncing.

## Errors

Meta Ads' sorting, with a refusal naming a Page or Instagram scope asking for a fresh sign-in.
