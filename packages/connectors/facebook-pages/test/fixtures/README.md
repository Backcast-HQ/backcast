# Facebook Pages fixtures

These responses are **made up and built by hand from Meta's Graph API reference** (Page insights,
v26.0, https://developers.facebook.com/docs/graph-api/reference/insights), not recorded from a
real Page: none was available when the connector was written. Every id, name, token and number is
made up (Page `100000000000001` "Demo Page" and `100000000000002` "Demo Outlet Page", user
`900000000000001`, tokens `demo-user-token` and `demo-page-token`). The day-by-day values follow
a formula in the throwaway script that wrote `recordings.json`, so the tests can compute them.

`recordings.json` holds, for 2026-09-01 to 2026-12-06:

- `me`, `me/accounts` and the Page's `id,name` and `access_token`.
- `/{page-id}/insights` with `period=day` for the daily metrics, `page_media_view` with
  `breakdown=is_from_ads`, and `page_total_media_view_unique` for `day`, `week` and `days_28`.
  Each value's `end_time` closes a Pacific day: 08:00 UTC in standard time, 07:00 in daylight
  time. The follows and unfollows add up to the change in `page_follows` every day.
- `/{page-id}/published_posts` with five posts: a photo, a reel, an album, a status and a link.
- A batched read (`/?ids=...&fields=insights.metric(...).period(lifetime),shares,comments.summary(true).limit(0)`)
  with each post's lifetime counters, keyed by post id; two posts have no `shares`.

`test/replay.ts` matches a request by its path and parameters other than `since`, `until`, `after`
and `appsecret_proof`, then cuts each series to the days asked for and each listing to the times
asked for, as Meta's server would, so one recording answers every window a sync or a backfill
plans.

## What the reference leaves open, and these fixtures assume

- **Breakdown shape.** `page_media_view` with `breakdown=is_from_ads` returns each value as an
  object keyed by the breakdown's value (`{"false": organic, "true": from ads}`), as reactions are
  keyed by type.
- **Dates.** `since` and `until` as dates return the values whose `end_time` falls after `since`
  and up to `until`; every value's `end_time` is midnight Pacific.
- **Paging.** A request of at most 90 days comes back whole, with no further page to follow.
- **Follows.** `page_daily_follows` is the day's new follows, and `page_daily_unfollows_unique` the
  day's unfollows; together they may or may not track `page_follows`, which the connector checks.
- **Posts.** `published_posts` takes `since` and `until` as unix seconds, and an attachment's
  `media_type` and `type` say a post's format; a reel's attachment links to `/reel/`.
- **Post insights.** `?ids=` with `fields=insights.metric(post_media_view,post_total_media_view_unique,post_reactions_by_type_total,post_clicks).period(lifetime)`
  answers each post by id with the Page token. `post_media_view` is the post's views and
  `post_total_media_view_unique` its reach (Meta's November 2025 replacements for impressions);
  reactions come keyed by type. `shares` is left out when no one shared the post, and
  `comments.summary(true)` gives `total_count`. A grant without `read_insights` is code 10.

**Before the Beta label comes off, re-record every file here from a real Facebook Page** (with at
least 100 likes): check the breakdown's shape and keys, the `end_time` days, whether follows and
unfollows track the follower total, the post formats, the post insights' names and shape (and whether every post type accepts them all,
`shares` left out at 0), the error a grant without post insights gets, and what App Review a self-hoster's app
needs for these permissions; strip the tokens, ids, names and post text, and check the connector
still passes.
