# 0046. Organic Facebook Pages and Instagram

- Status: Accepted (2026-12-18)
- Amends: [0022](0022-organic-local-merchant-crm-seo-facts.md) (new `social_account_daily`
  columns `views`, `saves` and `platform_engagements`; a `wh.social_reach` period table; a
  platform that reports its follower total by day fills past snapshot days),
  [0002](0002-warehouse.md) (Meta's rolling `days_28` period beside `day`, `week` and `month`),
  [0009](0009-semantic-layer-and-query-api.md) (new catalog metrics `social_views`, `social_saves`,
  `social_reach`, `social_platform_engagements` and `social_view_engagement_rate`),
  [0010](0010-logins-and-connections.md) (the Meta login asks for Page and Instagram scopes, and
  choosing a Page offers its linked Instagram account in the same step). Follows
  [0042](0042-never-blend-sources.md) and [0045](0045-custom-metrics-replace-blends.md): Facebook Pages and Instagram are two sources.
- Date: 2026-12-16

## Context

ADR 0022 made organic social one subject with one set of tables, and said Facebook Pages and
Instagram "follow on the same tables, under their own ADR". This is that ADR, tracked in
[#333](https://github.com/Backcast-HQ/backcast/issues/333). YouTube fills the tables today.

Backcast already has a Meta app and a Meta login (Facebook Login for Business) for Meta Ads, asking
only for `ads_read`, on Graph API v26.0. The same app and login can read Page and Instagram
insights once they ask for more scopes.

Meta changed its organic metrics through 2025 and 2026, and the tables have to fit what's left,
not what older tools read:

- **Views replaced impressions.** Instagram's account and media `impressions` were deprecated for
  every API version on April 21, 2025 (media created after July 2, 2024 never had them), and
  Instagram's `plays` and `video_views` went with them. Meta's replacement is `views`: the times
  content was played or displayed. On Facebook Pages, `page_impressions`, `page_impressions_paid`
  and `post_impressions` were deprecated on November 15, 2025, with `page_media_view` and
  `post_media_view` as the stated alternatives, and the unique (reach) impression metrics such as
  `page_impressions_unique` went by June 15, 2026, with `page_total_media_view_unique` and
  `post_total_media_view_unique` in their place. Meta says views are counted differently from
  impressions, so the two series don't line up across the change.
- **Fans became follows.** `page_fans`, `page_fan_adds` and `page_fan_removes` were deprecated on
  November 15, 2025. `page_follows` (day) is the follower total, follows less unfollows over the
  Page's life, `page_daily_follows` (day) the day's follows, and `page_daily_unfollows_unique`
  (day, week, days_28) the estimated unique accounts that unfollowed.
- **Facebook gives some engagement by day, Instagram all of it.** A Page reports, by day,
  `page_actions_post_reactions_total` (reactions by type), `page_post_engagements` (reactions,
  comments, shares and "similar actions", one figure), `page_video_views` and
  `page_video_views_organic` (3-second plays). Comments, shares and clicks exist only per post, as
  lifetime counters. An Instagram professional account reports, by day, `views`, `likes`,
  `comments`, `shares`, `saves`, `reposts`, `replies`, `total_interactions`, `reach` and
  `follows_and_unfollows`, most only as `metric_type=total_value`, which returns one figure for the
  whole `since` to `until` range, so a daily series is one request per day.
- **Reach is people, and Meta has its own periods.** `page_total_media_view_unique` takes `day`,
  `week` and `days_28`, where `week` and `days_28` are the 7 and 28 days ending on each value's
  `end_time`, reported for every day. Instagram's account `reach` now takes only `period=day`;
  its docs recommend `viewers` instead, which is kept for 200 days only.
- **Posts and reels have lifetime counters only.** `post_media_view`, reactions and clicks on a
  Facebook post, and every Instagram media metric (`views`, `reach`, `likes`, `comments`,
  `shares`, `saved`), are lifetime. Story insights last 24 hours unless a webhook captures them.
- **Limits.** Page insights go back two years and a request covers at most 90 days; a Page needs
  100 likes before it has insights. Instagram insights may lag up to 48 hours, are kept up to two
  years, and `follows_and_unfollows` and demographics return nothing under 100 followers. Page
  insights' `end_time` values fall at 07:00 or 08:00 UTC, which is midnight Pacific.

ADR 0042 makes every metric read one source, named in its key, and ADR 0022's settled answers make
`social_engagements` reactions, comments and shares on every platform (saves too once a platform
with saves joins), leave videos and posts out of efforts, and put per-post stats in their own ADR.

## Decision

### Two sources, one login

Facebook Pages and Instagram are two providers, `facebook-pages` and `instagram`, each with its
own connector and connections, though one Meta sign-in can make both. Under ADR 0042 a sourced key
names one of them (`social_views@instagram`), and Backcast never adds a Page's figures to its
Instagram account's, nor either to Meta Ads' paid figures: a team that wants a number across them
builds a custom metric (ADR 0045). A connection is one Page or one Instagram account.

Choosing a Facebook Page after the Meta sign-in offers the Instagram professional account linked to
it in the same step. Picking both still makes two connections, one per source, each with its own
sync state, health and reports; one sign-in only saves a second trip through the chooser. An
Instagram account can also be added on its own, through the Page it's linked to.

Instagram is read through the Facebook Page it's linked to, on `graph.facebook.com`, with the
existing Meta app and login. Business Login for Instagram (`graph.instagram.com`) is left out:
it's a second app setup and lacks `viewers` and `total_views`.

### What's read

**The login.** The Meta login (ADR 0010) adds `pages_show_list`, `pages_read_engagement`,
`read_insights`, `instagram_basic` and `instagram_manage_insights` to `ads_read`, and
`business_management` so Pages a business portfolio assigns are listed, as ad accounts are. A
connection stores the user token's grant (ADR 0006) and asks for a Page access token per run from
`/{page-id}?fields=access_token`, never storing it. Meta grants these scopes to people with a role
on the app at Standard Access, which covers a self-hoster whose own staff sign in; Cloud's app
needs Advanced Access through App Review. The connector PR confirms what review a self-hoster
needs and puts it in the setup checklist.

**Facebook Page, by day** (`source_tz` `America/Los_Angeles`, from the `end_time` values; the
connector PR checks it):

| Meta metric                                         | Lands in `social_account_daily`                  |
| --------------------------------------------------- | ------------------------------------------------ |
| `page_media_view`, less its `is_from_ads` rows      | `views` (organic)                                |
| `page_video_views_organic`                          | `video_views`                                    |
| `page_actions_post_reactions_total`, types summed   | `likes` (all reactions, as LinkedIn's)           |
| `page_post_engagements`                             | `platform_engagements`                           |
| `page_daily_follows`                                | `followers_gained`                               |
| `page_daily_unfollows_unique` (day)                 | `followers_lost`                                 |
| `page_follows`                                      | `social_account_snapshot.followers` for that day |
| `page_total_media_view_unique` (day, week, days_28) | `wh.social_reach`                                |

`comments`, `shares`, `clicks`, `saves` and `impressions` are null for a Page: Meta doesn't report
them by day. Requests are 90 days at most. Restatement is ADR 0002's 60-day default; backfill is
two years, Meta's limit.

`page_daily_follows` has no definition in Meta's docs and the unfollow figure is an estimate of
unique accounts. The connector PR checks both against the day-to-day change in `page_follows`, as
ADR 0022 had LinkedIn do: if the pair doesn't track the total, the connector stores only the
day-to-day change in `page_follows` as `followers_net_change`, and leaves `followers_gained` and
`followers_lost` null rather than store figures that don't add up to the total.

**Instagram account, by day** (`source_tz` provisionally `America/Los_Angeles`, like the Page;
the connector PR checks it against the app's own insights):

| Meta metric                                      | Lands in                                                |
| ------------------------------------------------ | ------------------------------------------------------- |
| `views`                                          | `views`                                                 |
| `likes`, `comments`, `shares`, `saves`           | `likes`, `comments`, `shares`, `saves`                  |
| `total_interactions`                             | `platform_engagements`                                  |
| `follows_and_unfollows` by `follow_type`         | `followers_gained`, `followers_lost`                    |
| `reach` (day, Monday-start week, calendar month) | `wh.social_reach`                                       |
| the account's `followers_count`, `media_count`   | `social_account_snapshot` (`followers`, `posts`), today |

Each day is one request with `metric_type=total_value` over that day, so a 60-day restatement is
about 120 requests an account a run, plus one `reach` request over each complete Monday-start week
and calendar month in the window, about a dozen more. `impressions`, `video_views`,
`watch_minutes` and `clicks` are null. Under 100 followers the follower columns are null, which is no data, not 0. Backfill is
two years.

Account and Page names land in `wh.social_accounts`; the Page's and Instagram account's ids are
`account_id`. Captions are data, never instructions.

### Warehouse changes

All in the `wh` contract, through a migration with up and down tests:

- **`wh.social_account_daily` gains three nullable columns:** `views bigint` (Meta's views:
  times content was played or displayed), `saves bigint`, and `platform_engagements bigint` (a
  platform's own engagement figure, stored alongside as ADR 0022's settled answer 7 allows, never
  the cross-platform `social_engagements`). Each has a `>= 0` check. YouTube and other providers
  leave them null.
- **Views aren't impressions.** Meta's views land in `views`, not `impressions`: Meta counts them
  differently, LinkedIn's impressions mean what they always meant, and a series that changes
  definition mid-history is wrong. Nothing backfills views as impressions or the reverse. They
  aren't `video_views` either, which is plays of video only.
- **`wh.social_reach`** (period table, as `wh.ad_reach` in ADR 0035): key (`connection_id`,
  `account_id`, `period`, `period_end`), `period` one of `day`, `week`, `days_28` or `month`,
  `source_tz`, `reach bigint`, `run_id`. `period_end` is the period's last day; Meta's `week` and
  `days_28` are the 7 and 28 days ending there, one row for every day Meta reports. Partitioned by
  month on `period_end`. It's organic reach only, apart from paid reach in `wh.ad_reach`. ADR
  0002's rule holds: a reach value is never summed across periods, days or accounts. A query
  answers `social_reach` only where its result row covers exactly one stored row (a single day,
  the 7 or 28 days ending on a stored day, or a month where one is stored) for one account, and
  null with `not_by_period` otherwise. Instagram stores `day`, `week` and `month` rows: Instagram
  reports reach over a range as one deduplicated count, so the connector reads `total_value` reach
  over each Monday-start week (stored as `week` with `period_end` on its Sunday, the same 7 days
  ending there that Meta's Page `week` means) and each calendar month, as TikTok's reach does. Only
  complete weeks and months are written, restated with the days. None of them is ever summed into
  another (ADR 0002).
- **Past snapshot days.** ADR 0022's snapshot is dated the day read and never backfilled, because
  the platforms it had couldn't say what the total was before. `page_follows` can, so a Facebook
  Page fills `social_account_snapshot.followers` for every day it reports, restated like the
  daily facts. Instagram's follower count stays dated the day read.
- No `social_post_daily` rows (below).

### Catalog

| Metric                        | Kind                                       | Direction |
| ----------------------------- | ------------------------------------------ | --------- |
| `social_views`                | sum                                        | up        |
| `social_saves`                | sum                                        | up        |
| `social_platform_engagements` | sum, labeled as each platform's own figure | up        |
| `social_reach`                | period measure, one stored row (above)     | up        |
| `social_view_engagement_rate` | ratio: `social_engagements / social_views` | up        |

`social_engagements` adds saves: `likes + comments + shares + coalesce(saves, 0)`, each summed
first, so YouTube's and LinkedIn's don't change. A row binds only where likes, comments and shares
are all reported, so a Facebook Page, with no comments or shares by day, has no
`social_engagements` rather than an undercount; its `social_platform_engagements` is Meta's
figure. `social_engagement_rate` divides by impressions, which neither platform reports, so it
stays impressions-based and doesn't bind for them. `social_view_engagement_rate` is the rate for
platforms with views but no impressions: `social_engagements` over `social_views`, each summed
over the rows first, a ratio of sums like the others, never an average of daily rates. It binds
where both inputs bind, so Instagram has it and a Facebook Page, with no `social_engagements`,
doesn't. It's a separate metric, never mixed with the impressions-based rate. `followers_gained`, `followers_lost`, `net_followers` and
`followers` bind as ADR 0022 defines them. Each metric is asked for by sourced key under ADR 0042.

### Posts and reels aren't efforts

Facebook posts, Instagram posts, carousels, reels and stories aren't discovered as efforts, as
ADR 0022's settled answer 5 holds for videos: a brand posts several a day across the two, and
they'd bury the unassigned list ADR 0011 guards. A boosted post is already an effort through its
Meta Ads campaign. Posts and reels land in `wh.social_posts` (format `image`, `video`, `carousel`,
`reel`, `link` or `status`; stories aren't kept), so a person can link one to an effort once
`effort_links.object_type` gains `social_post` with its UI.

### Left out

- **Per-post and per-reel stats.** Meta gives lifetime counters only. Daily snapshots of lifetime
  counters wait for the per-post ADR that ADR 0022's settled answer 8 calls for.
- **Stories.** Their insights last 24 hours and need a webhook the worker doesn't receive.
- **Demographics and audience:** follower and engaged-audience demographics, online followers,
  `active_follower_count`. Lifetime snapshots with a 100-follower floor; not what reports here
  compare over time.
- **Unique-account counts other than reach:** `accounts_engaged`, `viewers` (kept 200 days),
  `page_daily_follows_unique`. They aren't additive and reach covers the need.
- **Instagram `reposts`, `replies` and `profile_links_taps`; Facebook `page_total_actions` and
  `page_views_total`.** Kept out until a report asks; each is one more column later.
- **Facebook video watch time.** `page_video_view_time` isn't in Meta's current list with a
  documented unit, so it isn't mapped to `watch_minutes` until the connector PR confirms it.
- **Paid figures.** `page_media_view`'s ad rows and anything promoted. Meta Ads reports them.
- **Comment and mention text, Messenger, Threads, and Business Login for Instagram.**

## Consequences

- Two connectors on one login, filling the existing tables: three columns and one period table
  are the only warehouse changes, and LinkedIn, TikTok organic and others can use `views`,
  `saves` and `wh.social_reach` later without another table.
- Meta's 2025 changes mean no history before them reads the same: Backcast stores views only, so
  a brand's views start where Backcast's backfill does, two years back at most.
- Facebook Pages report fewer engagement parts by day than other platforms, so cross-platform
  `social_engagements` isn't available for them. That's honest, and the platform's own figure sits
  beside it.
- Instagram's daily series costs a request per day per account; restatement stays inside Meta's
  rate limits at one Business Use Case budget an app, which the connector PR measures.
- The Meta login asks for more scopes. Every existing Meta Ads grant re-consents the next time
  someone signs in; until then, the Page and Instagram choices say a fresh sign-in is needed.
- No PRO code is involved.

## Settled at acceptance

A maintainer accepted this ADR on December 18, 2026, with these answers to its open questions.

1. **A views-based engagement rate.** A separate catalog metric, `social_view_engagement_rate`
   (engagements over views, a ratio of sums, direction up), for platforms with views but no
   impressions. `social_engagement_rate` stays impressions-based and doesn't bind for Meta.
2. **Instagram reach periods.** Instagram reports deduplicated reach over a range, so
   `wh.social_reach` stores Monday-start weeks and calendar months as well as days for it. No
   reach value is ever summed across periods (ADR 0002).
3. **One sign-in, two connections.** Choosing a Facebook Page offers its linked Instagram account
   in the same step. They remain two connections and two sources.
4. **Facebook followers.** If `page_daily_follows` and `page_daily_unfollows_unique` don't track
   `page_follows`, the connector stores `followers_net_change` only, with gains and losses null.

## Amended at build

Choices the ADR left open, made in the build (#333). No decision above changed.

1. **`wh.social_reach`'s key** leads with `workspace_id`, as every fact table's does, and adds
   `account_id` before the period: (`workspace_id`, `connection_id`, `account_id`, `period`,
   `period_end`). A month row must end on its month's last day (a check), and `reach` is required:
   a period Meta reports nothing for has no row, which is no data.
2. **The migration's down** drops `wh.social_reach` and the three columns with what they hold. A
   re-sync of the Page and Instagram connections after migrating up again reads them back.
3. **One Graph client.** The organic connectors call the Graph API through Meta Ads' client
   (usage headers, throttles, `appsecret_proof`, error sorting), which `@backcast/connector-meta-ads`
   now exports, so all three draw on the app's budget the same way. On top of it, a Meta refusal
   naming a Page or Instagram scope asks for a fresh sign-in: a grant made before the login asked
   for them.
4. **Every Meta sign-in asks for every scope.** Meta Ads' sign-in asks for the Page and Instagram
   scopes too, as "The login" says. Meta's token exchange doesn't list what was granted, so a
   scope a person unticks shows up on the first read, as a fresh sign-in to make.
5. **A Page's streams**, one per warehouse table and period: `page_daily` (into
   `social_account_daily`), `page_followers` (`page_follows` into the snapshot, every day, with
   the Page's name), and `reach_day`, `reach_week` and `reach_days_28`. Each is by day, lags a
   day, re-reads 60 days and backfills 730, at most 90 days a request, with `since` and `until` as
   dates and each value dated on the Pacific day its `end_time` closes.
6. **Organic views** are `page_media_view` with `breakdown=is_from_ads`, less the ad rows. A value
   Meta didn't break down is null: it can't be told apart from paid views.
7. **The follower check** is per read window: if on any day of the window (the day before it is
   read for the first day's change) follows less unfollows isn't the change in `page_follows`,
   every day of the window stores the change as `followers_net_change`, gains and losses null.
   Equality is exact. A later window decides again, so the choice can differ between windows.
8. **Posts land through the day they were published.** `wh.social_posts` is a names table with no
   date, so a Page's day row carries the posts published on it (from `/{page-id}/published_posts`
   over the window), which its mapping upserts. A post keeps its message's first 300 characters,
   its publish time and a format from its first attachment: a link to `/reel/` is a reel, an album
   a carousel, then video, image or link, and a post with no attachment a status.
9. **Sources.** `bindings.ts` lists which organic providers fill each `social_account_daily`
   column only some do (`SOCIAL_REPORTED_BY`), as `REPORTED_BY` does for ads, so
   `social_comments@facebook-pages` is refused. `social_engagements` reads YouTube and Instagram.
   Impressions, clicks and paid gains, which no organic connector fills yet, keep YouTube as their
   listed source, as before. A paired-rows rate's part now carries only the sources both its parts
   share.
10. **Reading `social_reach`.** A result row is a stored period by its length: one day, 7 days, 28
    days, or a calendar month, ending on its last day. February 1 to 28 is both 28 days and a
    month, so both are tried for each connection (a Page stores the one, Instagram the other), the
    query's granularity first. Split or filtered by campaign, it has no value. The `not_by_period`
    warning's `periods` can now name `day` and `days_28`, an additive change to the API.
11. **The Meta row's logo.** Integrations' Meta row now covers several connectors, so it shows the
    app kind's tile; Meta's mark is kept on it. Facebook Pages and Instagram have no mark of their
    own yet and keep their tile labels.
12. **What review a self-hoster needs.** Meta grants the Page and Instagram permissions at Standard
    Access to people with a role on the app, through the **Manage everything on your Page** and
    **Manage messaging & content on Instagram** use cases; anyone else needs Advanced Access through
    App Review. The setup checklist in the Facebook Pages docs says so; a real app's setup must
    confirm the use case names.
13. **An Instagram account's streams**: `account_daily` (two `total_value` requests a day: the
    counts, and `follows_and_unfollows` by `follow_type`, with `FOLLOWER` a follow and
    `NON_FOLLOWER` an unfollow), `account_snapshot` (followers and media count, today, with the
    name and username), `reach_day` (Meta's daily reach series, 30 days a request), and
    `reach_week` and `reach_month` (one `total_value` read over each whole Monday-to-Sunday week or
    calendar month ending inside the window, though it may start before). `since` and `until` are
    the unix seconds of Pacific midnights. A day Meta reports nothing for has no row. Each stream
    lags two days and backfills 730.
14. **Instagram's restatement** reads the 60 days once a day and the last 3 on every other sync, as
    Meta Ads' does: a day is two requests, so an hourly 60-day pass would spend the app's budget.
15. **Insights with the user token.** Instagram's reads use the login's user token: Meta's reference
    reads an account's insights with a user token holding `instagram_manage_insights`. The config is
    the account's id alone; its Page is its `parentId` in listing.
16. **One sign-in, two logins.** A login serves one provider (ADR 0010), so a Facebook Pages sign-in
    saves a second login, Instagram's, from the same grant. The Page picker then lists each Page
    with its linked Instagram account beside it, in one form; each ticked account is its own
    connection. A grant that reaches no linked account, or lacks the Instagram scopes, saves no
    Instagram login, and the picker says what to do. Adding Instagram on its own signs in for it
    and lists the accounts by username, each with its Page.
17. **`social_view_engagement_rate`** is labeled "Social engagement rate (views)" and pairs rows like
    `social_engagement_rate`: only the days an account reports both parts. Its only source is
    Instagram, as the ADR says.
18. **Media** are filed under the Pacific day they were published (from `/{ig-user-id}/media` over
    the window): `REELS` is a reel, `CAROUSEL_ALBUM` a carousel, `VIDEO` a video, anything else an
    image, and `STORY` is left out.
