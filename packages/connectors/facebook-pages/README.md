# Facebook Pages connector

Reads a Facebook Page's organic performance by day from Meta's Page insights on the Graph API
(v26.0), as ADR 0046 decides. In beta: built from Meta's reference, not yet synced from a real
Page.

## Connecting

A login is a Meta user token, from the same Meta app and sign-in as Meta Ads: every Meta sign-in
asks for `ads_read` and the Page and Instagram scopes (`pages_show_list`,
`pages_read_engagement`, `read_insights`, `instagram_basic`, `instagram_manage_insights`,
`business_management`). The login is keyed by the person's Meta id. A connection's config is the
`pageId`. Each run asks for the Page's own token from `/{page-id}?fields=access_token` with the
user token and never stores it; a Page the person has no task on gives none, which is lost
access. A Meta error naming one of the Page or Instagram scopes asks for a fresh sign-in: a grant
made before the login asked for them.

The Graph client (usage headers, throttles, `appsecret_proof`, error sorting) is Meta Ads'
(`@backcast/connector-meta-ads`), shared because both read through the same app's budget.

## Streams

Every stream is by day, Pacific (Meta's day for Page insights, from each value's `end_time`),
re-reads 60 days, lags a day and backfills two years, at most 90 days a request.

| Stream           | Meta metrics                                                                                                                                                                 | Lands in                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `page_daily`     | `page_media_view` by `is_from_ads` (less the ad rows), `page_video_views_organic`, `page_actions_post_reactions_total` (summed), `page_post_engagements`, follows, unfollows | `wh.social_account_daily`, `social_posts`  |
| `page_followers` | `page_follows`, and the Page's name                                                                                                                                          | `wh.social_account_snapshot` for every day |
| `reach_day`      | `page_total_media_view_unique`, `period=day`                                                                                                                                 | `wh.social_reach`, `day`                   |
| `reach_week`     | the same, `period=week` (the 7 days ending on each day)                                                                                                                      | `wh.social_reach`, `week`                  |
| `reach_days_28`  | the same, `period=days_28`                                                                                                                                                   | `wh.social_reach`, `days_28`               |

`page_daily` also lists the Page's `published_posts` over the window and carries each day's posts
(id, message cut to 300 characters, publish time, and format from the first attachment: reel,
carousel, video, image, link or status), which land in `wh.social_posts`.

Follows and unfollows are checked against the day-to-day change in `page_follows` over each read
window (the day before the window is read too): if on any day `page_daily_follows` less
`page_daily_unfollows_unique` isn't that change, every day of the window stores the change as the
net change, with gains and losses null.

A `page_media_view` value Meta didn't break down is no data: it can't be told apart from paid
views.

## Errors

Meta Ads' sorting: 190 asks for a new login, throttles wait, 5xx retries. On top of it, a refusal
naming a Page or Instagram scope asks for a fresh sign-in.
