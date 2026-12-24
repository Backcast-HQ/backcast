# Instagram fixtures

These responses are **made up and built by hand from Meta's Graph API reference** (Instagram User
insights and media, v26.0, https://developers.facebook.com/docs/instagram-platform/api-reference),
not recorded from a real account: none was available when the connector was written. Every id,
name, token, caption and number is made up (account `17841400000000001` "@demoshop", linked to Page
`100000000000001` "Demo Page", user `900000000000001`, token `demo-user-token`). The day-by-day
values follow a formula in the throwaway script that wrote `recordings.json`, so the tests can
compute them.

`recordings.json` holds, for 2026-09-01 to 2026-12-05:

- `me`, `me/accounts` with each Page's `instagram_business_account`, and the account's fields.
- For each day, the `total_value` counts and `follows_and_unfollows` by `follow_type`, each keyed by
  that day's Pacific `since` and `until`. On 2026-11-10 the follows have no breakdown, as for an
  account under 100 followers. Days outside the range answer `{"data": []}`: no data.
- `reach` as a daily series, and as `total_value` over each Monday-to-Sunday week and calendar
  month in the range.
- `/media` with a carousel, a reel, a story and an image, each but the image with its `permalink`
  (made-up shortcodes); the image has none, as Meta leaves it out of media flagged for copyright.
- A batched read (`/?ids=...&fields=insights.metric(views,reach,likes,comments,shares,saved,total_interactions)`)
  with the lifetime counters of the carousel, the reel and the image, keyed by media id.

`test/replay.ts` matches a request by its path and parameters other than `since`, `until`, `after`
and `appsecret_proof`; a recording that names `since` matches only that range. A series and a
listing without one are cut to the range asked for, as Meta's server would.

## What the reference leaves open, and these fixtures assume

- **Days.** `since` and `until` as unix seconds at Pacific midnights give that day's figures, and a
  daily series' `end_time` closes a Pacific day, as a Page's does. ADR 0046 calls the zone
  provisional.
- **Shapes.** `total_value` is `{"value": n}`, and with `breakdown=follow_type` adds
  `breakdowns[0].results`, each with `dimension_values` `FOLLOWER` or `NON_FOLLOWER`.
- **Reach.** `reach` with `period=day` and no `metric_type` is a daily series; with
  `metric_type=total_value` over a week or a whole month (up to 31 days) it's one deduplicated count.
- **Media.** `/media` takes `since` and `until`, and `media_product_type` says `REELS` or `STORY`.
- **Token.** A user token with `instagram_manage_insights` reads the account's insights; no Page
  token is needed.
- **Media insights.** `?ids=` with `fields=insights.metric(...)` answers each media by id, each
  metric as `{"name", "period": "lifetime", "values": [{"value": n}]}`, and every one of the seven
  metrics is accepted for posts, carousels and reels alike; a missing grant is code 10.

**Before the Beta label comes off, re-record every file here from a real Instagram professional
account**, with at least 100 followers: check the zone of `since` and `until` against the app's own
insights, the shapes above, whether a month longer than 30 days is accepted, the request count of a
60-day pass against the app's budget, that a user token reads insights, the media insights' shape,
which metrics a carousel or reel refuses, and the error a grant without
`instagram_manage_insights` gets; strip the tokens, ids,
names and captions, and check the connector still passes.
