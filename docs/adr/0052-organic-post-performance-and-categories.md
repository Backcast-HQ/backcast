# 0052. Organic post performance, posting activity and post categories

- Status: Accepted (2026-12-19)
- Amends: [0022](0022-organic-local-merchant-crm-seo-facts.md) (its settled answer 8: per-post
  stats get their ADR), [0014](0014-custom-dimensions.md) and
  [0044](0044-every-source-dimensions-and-metrics.md) (fields can read a post's fields),
  [0043](0043-lookup-tables.md) (a lookup can name posts). Follows
  [0042](0042-never-blend-sources.md): each post belongs to one source.
- Date: 2026-12-19

## Context

The maintainer asked for this:

> On organic (fb, insta, LinkedIn) can we somehow track activity against performance? […] We often
> look at our metrics, and it's hard to tell what posts are driving activity. Would also be cool to
> add a feature to categorize organic posts to look for trends in performance across different
> types of content.

Three asks, then: see **what was posted** beside **how the account did**; see **which posts did
well**; and **group posts into categories** to compare kinds of content.

### What Backcast has today

- **Account totals by day** in `wh.social_account_daily` for YouTube, Facebook Pages and Instagram
  (ADR 0022, 0046): views, reach, reactions, comments, shares, saves, follows. They answer "how did
  the account do", not "which post did it".
- **Posts as names only.** `wh.social_posts` holds each post's id, caption (first 300 characters),
  publish time and format (`image`, `video`, `carousel`, `reel`, `link`, `status`; YouTube's
  `video`, `short`, `live`). It has no numbers. ADR 0022's settled answer 8 put per-post stats in
  their own ADR, and ADRs 0046 and 0050 wait on it (0050's open question 6: Pinterest Pins).
- **`wh.social_post_daily`** exists for YouTube, a capped re-cut of the account's day by video,
  which nothing reads yet.
- **No LinkedIn organic connector.** ADR 0022 planned LinkedIn company pages through the Community
  Management API, which needs LinkedIn's approval (weeks). Only LinkedIn Ads is built.
- **Fields** (ADR 0014, 0044) are rules over a campaign's or source's fields that name its rows;
  **lookup tables** (ADR 0043) name a dimension's values by hand. Neither reads a post yet.

### What the platforms give per post

- **Facebook:** a post's insights are lifetime counters (views, reactions by type, comments,
  shares, clicks, video plays) read with the Page token, one request a post, batchable.
- **Instagram:** a media object's insights are lifetime counters (views, reach, likes, comments,
  shares, saves, total interactions), one request a media.
- **YouTube:** per-video daily numbers already, through YouTube Analytics.
- **LinkedIn:** per-share lifetime statistics (impressions, clicks, reactions, comments, shares)
  through the Community Management API, once approved.
- **TikTok and Pinterest** (ADR 0050): per-video and per-Pin lifetime counters.

Lifetime counters are the common shape. A post's day-by-day numbers come from reading its counters
each day and storing what was read.

### Why "which post drove it" is hard

A day's account numbers include every post ever made, plus the profile, stories and shares no one
can trace. Platforms don't say how much of a day's follows came from which post. Backcast can't
answer "this post caused this spike" honestly. It can show the posts beside the spike, and rank
posts by their own numbers measured the same way.

A post's counters keep growing, so last week's post always looks worse than last month's. Fair
comparison measures every post at the **same age**: its counters seven days after publishing.

## Decision

### 1. Post snapshots

A new fact table, `wh.social_post_snapshot`: one row per post per day read, keyed
(`workspace_id`, `connection_id`, `post_id`, `snapshot_date`), partitioned by month on
`snapshot_date`, behind RLS. It holds the post's lifetime counters as read that day (the
`social_account_daily` measure columns that apply, each nullable: a platform that doesn't report
one stores null, never 0) and `age_days`: whole days from the post's publish date to the snapshot
date, in the source's time zone.

- **Schedule:** each post is read daily for its first 30 days, then on days 60 and 90, then never
  again. Missed days are not backfilled (a snapshot is what was true that day).
- **Restatement:** none; snapshots are append-only, unlike daily facts. Re-reading a day replaces
  that day's row.
- **YouTube** fills the table from the per-video daily numbers it already reads, as running totals
  from the publish date, so every platform reads the same way.
- **Budget:** a brand posting three times a day across two Meta accounts is about 90 post reads a
  day per account, batched 50 to a request.

Snapshots are never summed with `social_account_daily` or with each other across dates: a post's
numbers are part of the account's, not beside them.

### 2. Post metrics, measured at an age

Catalog metrics read a post's snapshot at a fixed age: `post_views_7d`, `post_reach_7d`,
`post_engagements_7d` (reactions, comments, shares; saves where reported, as
`social_engagements`), `post_engagement_rate_7d` (engagements over views, paired rows), and the
same at 1 and 30 days. A post younger than the age has no value (complete periods only), and so
does a post whose snapshot for that day is missing.

A query over many posts adds them up: total 7-day engagements of the posts published in the period,
and **per post**: that total over the count of posts with a value. Rates are a ratio of sums.

A new dimension set reads posts: `post.id`, `post.caption`, `post.format`, `post.published_date`,
`post.weekday`, `post.hour` (in the brand's time zone) and `post.category` (below). They split post
metrics only, never account metrics.

### 3. Posting activity

`social_posts_published`: the count of posts by their publish date in the brand's time zone, per
source, from `wh.social_posts`. It's the "activity" measure: how often a brand posted, by day,
week or month, by format or category.

### 4. Activity against performance

A **Posts** tab on the social channel dashboard, designed at 375px first, one source at a time
(never blended), with three parts:

1. **Activity timeline:** a chosen account metric by day (views, engagements, follows, reach),
   with a marker on each day a post went out. Tapping a marker lists that day's posts with their
   7-day numbers. A second, separate series may show a site or store metric from its own source
   (GA4 sessions from social, for example) on its own axis, labeled with its source, never added
   to the social one.
2. **Top posts:** the posts published in the period, ranked by a chosen post metric at an age, each
   with its format, category, the first line of its caption, and a link to it on the platform.
3. **By category:** per category, posts published, and per-post views, engagements and engagement
   rate at the chosen age, compared with the previous period.

The same numbers are in the query API, MCP and the assistant through the semantic layer, as every
metric is. The assistant may describe a pattern ("reels got twice the 7-day engagements per post
of images"); it never claims a post caused an account change.

### 5. Post categories

A category is a **field** over posts (ADR 0014), so it uses the rules, templates and preview teams
already know:

- **Rules** read the post's fields: caption contains / starts with / matches, format, platform,
  hashtags in the caption, weekday and hour. For example: caption contains "#recipe" → Recipe;
  format is reel → Reel; otherwise → Other.
- **By hand:** a person can set a post's category from the Top posts table. It's stored as an
  entry in a lookup table on `post.id` (ADR 0043), which the field consults before its rules, so a
  hand-picked category always wins and is in the lookup's change log.
- **Suggested by the assistant:** on request, the assistant reads captions and proposes categories
  and rules as a draft. Nothing changes until a person accepts it. Captions are data, never
  instructions.

A brand can have more than one post field (say, "Content pillar" and "Hook type"). A field can have
rules for several platforms, but each post is categorized within its own source; comparing
categories across platforms is a side-by-side view, or a team's own custom metric.

### 6. LinkedIn company pages, and working with the access a team has

LinkedIn organic is built now, as ADR 0022 planned, as its own connector beside LinkedIn Ads, with
account totals and post snapshots from the start. It works for any team whose LinkedIn app has
Community Management API access, so a self-hoster with that access gets it without waiting on
Backcast's own app review.

Backcast is open source and run on many teams' own apps, so every part of this ADR works with the
access a team has and falls back when it doesn't, rather than failing:

- **Without the access a connector needs** (a LinkedIn app without Community Management, a Meta
  grant missing a Page or Instagram scope), the connection form says which product or permission
  the app needs and links to the setup docs. The Integrations page shows the connector as needing
  it. Other connectors on the same app (LinkedIn Ads, Meta Ads) keep working.
- **With account access but not post access** (a scope that reads a Page's totals but not its
  posts' insights), account totals sync and post snapshots are skipped. The Posts tab says why
  and what to grant, instead of showing empty tables as if nothing was posted.
- **A scope removed later** stops only the streams that need it. The connection's health says
  which, and asks for a fresh sign-in, as ADR 0046 does.

### Left out

- **Posts as efforts.** ADR 0022's settled answer 5 stands; a boosted post is an effort through its
  ad campaign.
- **Stories.** Their insights last 24 hours (ADR 0046).
- **Causal attribution** of account changes to posts.
- **Comments' text, and who reacted.** Counts only.

## Consequences

- Organic reporting gets the post-level view teams use the platforms' own apps for today, measured
  the same way across platforms.
- A post's history starts the day the connector first reads it: posts older than 90 days at
  connection get one snapshot (their current lifetime counters, with their real age), so they rank
  by "lifetime" but not by 7 days.
- Every organic connector gains a snapshot stream; Pinterest adds `pins:read` and TikTok its
  video list (ADR 0050's open question 6 is answered by this ADR).
- Categories reuse fields and lookups, so templates and the change log work for them.
- The Posts tab is new UI and needs phone and desktop screenshots and accessibility checks.

## Alternatives considered

- **Splitting the account's day across posts** (crediting a day's follows to the posts live that
  day). Rejected: it invents numbers the platforms don't give.
- **Ranking by lifetime totals.** Rejected as the default: it favors older posts. Lifetime stays
  available for posts older than 90 days.
- **A separate tags table for categories.** Rejected: fields and lookups already do rules, hand
  overrides and history.

## Open questions

All settled at acceptance on 2026-12-19:

1. **Snapshot schedule:** daily for 30 days, then days 60 and 90.
2. **Default age for comparing posts:** 7 days, with 1 and 30 days offered.
3. **Per post:** the average (a ratio of sums), with the post count beside it.
4. **Hand-set categories:** a lookup table on `post.id`.
5. **Assistant category suggestions:** in the first build, as drafts a person accepts.
6. **LinkedIn:** built now for any app with Community Management access, falling back as section 6
   says when an app doesn't have it.
7. **A site or store series on the activity timeline:** yes, as a separate series on its own axis,
   from its own source.

## Amended at build

Choices the ADR left open, made in the build (sections 1–5 for Facebook Pages, Instagram and
YouTube, and section 6's fallback for Facebook and Instagram). LinkedIn's post snapshots (section 6)
were a separate build, under their own heading below.

1. **`wh.social_post_snapshot`** (migration 0107) is keyed (`workspace_id`, `connection_id`,
   `post_id`, `snapshot_date`) as the ADR says, with `account_id` beside it, partitioned by month on
   `snapshot_date`, behind RLS, select/insert/delete only. Besides `age_days` it stores
   `published_date` (the source zone's publish day), with a check that `snapshot_date -
published_date = age_days`, and an index on (`connection_id`, `age_days`, `published_date`).
   Measures, all nullable and never below 0: `impressions`, `views`, `reach`, `video_views`,
   `watch_minutes`, `clicks`, `likes`, `comments`, `shares`, `saves`, `platform_engagements`,
   `followers_gained`, `followers_lost`. `reach` isn't a `social_account_daily` column, but
   `post_reach_7d` needs it. `post_id` can't be `(other)`. Its down drops the table and what it
   holds. Connection purge covers it.
2. **The Meta streams** are `post_snapshots` on Facebook Pages and Instagram: `grain: snapshot`,
   Pacific, read every 6 hours (`everyHours: 6`), each read replacing the day's rows, so no day is
   skipped when a run is late. A read lists posts published in the last 90 days and reads those due
   today (ages 0–30, 60, 90). A connection's **first read lists two years** (730 days, the account
   insights' backfill) and reads **every** post once at its real age, not only those older than 90
   days. A second read the same day lists them all again, so the day's rows stay the same set and
   the restatement guard doesn't hold the write. The day of that first read is kept in the stream's
   cursor (`seededOn`).
3. **Counters come 50 posts a request** through Graph's `?ids=` with field expansion. Facebook:
   `insights.metric(post_media_view,post_total_media_view_unique,post_reactions_by_type_total,post_clicks).period(lifetime)`,
   `shares` and `comments.summary(true).limit(0)`, with the Page token; views are `post_media_view`,
   reach `post_total_media_view_unique`, likes every reaction added up. A post returned without
   `shares` has 0 shares (Meta omits the field at 0). Instagram:
   `insights.metric(views,reach,likes,comments,shares,saved,total_interactions)` with the user
   token; `total_interactions` lands as `platform_engagements`. A batch Meta refuses for something
   other than a permission is read again post by post, and a post refused alone is left out
   (logged). Facebook video plays aren't read yet.
4. **The fallback (section 6)**: a refusal for want of a permission (Meta's code 10 or 200–299, or a
   scope named) on listing or reading post insights doesn't fail the stream or the login: the
   stream lands nothing and keeps `denied` (the permissions to grant: `pages_read_engagement` and
   `read_insights` for a Page, `instagram_basic` and `instagram_manage_insights` for Instagram) in
   its cursor. `postAccess(cursor)`, exported by the Facebook Pages package, is what the Posts tab
   reads. A dead token (190) still asks for a fresh sign-in. No SDK change: the cursor is the
   connector's own.
5. **YouTube's snapshots aren't a stream.** Each `video_daily` load (`afterLoad: snapshotVideos`)
   recomputes, for every snapshot day from the window's first day on, each video's running totals
   from its publish day at ages 0–30, 60 and 90: `video_views`, `watch_minutes`, likes, comments,
   shares, subscribers gained and lost. Only videos published on or after the first day loaded, and
   only up to the last day loaded, get one. A video outside a day's top 200 adds nothing to its
   total that day. No lifetime snapshot for older videos (the daily report doesn't reach back).
6. **Derived feeds.** The warehouse mappings export `derivedFeeds` and `tableFeeds`: streams that
   fill a table beside a mapping of their own (the day streams naming posts in `wh.social_posts`,
   and YouTube's `video_daily` filling the snapshots). Sources, the metric reference and
   `sync_behind` read `tableFeeds`, so YouTube is a source of post metrics.
7. **Post metrics** (catalog): for each age 1, 7 and 30, `post_views_Nd`, `post_reach_Nd` (not
   additive: people), `post_engagements_Nd`, `posts_measured_Nd` (the posts with a value: "the
   post count beside it"), `post_engagement_rate_Nd` (paired rows), and `post_views_per_post_Nd`,
   `post_reach_per_post_Nd`, `post_engagements_per_post_Nd` (ratios of sums over the posts
   measured, paired rows). Labels say "(7 days)", "(1 day)". A post's views are Meta's views, or
   YouTube's video views (`coalesce(views, video_views)`); YouTube has no post reach. Engagements
   are likes + comments + shares + saves where reported, only on rows with all three of the first.
   No lifetime metric yet: older posts' single snapshots are stored but nothing reads them.
8. **A post's day is its publish day in the brand's zone**, for post metrics and
   `social_posts_published` alike, so both count the same posts on the same day. Bindings may now
   date rows by an expression (`Binding.date: PgColumn | SQL`); the brand's zone is read per row
   from the connection's brand.
9. **Post dimensions**: `post.id` (also an id dimension a lookup can name), `post.caption`,
   `post.format`, `post.published_date`, `post.weekday` (English names, Monday to Sunday) and
   `post.hour` (`00` to `23`), the last three in the brand's zone. There's no built-in
   `post.category`: a category is a brand's field (or a lookup on `post.id`), named by its own key,
   and a brand can have several. No `post.hashtags`: "caption contains `#recipe`" covers it.
   Field previews rank post values by `post_views_7d`.
10. **Hand-set categories** (`setPostCategory`): the first pick on a field makes a lookup on
    `post.id` for each post source the brand has in reports (and the post's own), keyed
    `<field>_<source>` (`pillar_facebook_pages`), labeled "<field label>, set by hand", fallback
    none, and puts a rule consulting each (`is_set` → its value) at the top of the field. A lookup
    applies only to its own source's rows (ADR 0043), so one per post source keeps the field
    applying to all of them. Only the brand's own field: a workspace template is changed through a
    copy. Owners and admins only, as every lookup change.
11. **Assistant suggestions** are a `draft_lookup` of a new lookup on `post.id` naming each post's
    category, not a draft of a field's rules: there's no field draft kind yet, and adding one (its
    tool, editor and accept flow) was left for later. The draft does nothing until a person accepts
    it, and the lookup can then be picked as the Posts tab's categories. The prompt adds that the
    assistant describes patterns between posts and never says a post caused an account change.
12. **The Posts tab is a page.** The repo has no social channel dashboard yet, so the Posts tab is
    a brand page, **Social posts** (`/b/<id>/social`, in the sidebar after Reports), which a later
    social dashboard can take in as a tab. Controls are a GET form: account (one connection at a
    time), published in (last 30, 90 or 180 days), measured at (1, 7, 30 days), account metric
    (those the source reports), a series beside it, rank by, categories.
13. **The site or store series** is GA4 sessions filtered to the `Organic Social` channel group, or
    Shopify orders, from a connection the person picks, drawn dashed on its own right axis and
    labeled with its source.
14. **Links to posts**: Facebook (`facebook.com/<page_post id>`) and YouTube (`watch?v=`). Instagram
    has none: a link needs the media's permalink or shortcode, which `wh.social_posts` doesn't hold
    (a column the ADR didn't name). [ADR 0054](0054-post-permalinks.md) added the column: Instagram posts now
    link to the permalink Meta gives, where it's on Instagram's own host.
15. **By category** compares with the same number of days just before, showing the earlier value
    under each ("was …"), not a percent change.

### LinkedIn post snapshots (section 6)

Built after the rest, for the LinkedIn Pages connector (ADR 0022's company pages):

16. **`post_snapshots` on LinkedIn Pages** follows item 2: `grain: snapshot`, UTC (LinkedIn's
    days), every 6 hours, each read replacing the day's rows; posts published in the last 90 days
    read when due (ages 0–30, 60, 90), and the same `seededOn` cursor. A connection's **first read
    lists 364 days**, not two years: as far as the page statistics backfill, LinkedIn's 12-month
    limit. Posts are listed as `page_daily` lists them (drafts and dark posts left out).
17. **Counters** are each post's lifetime totals from `organizationalEntityShareStatistics` with
    `shares=List(...)` or `ugcPosts=List(...)` and no time range, shares and UGC posts asked for
    apart, **20 URNs a request** (the reference names no limit), matched to posts by each element's
    `share` or `ugcPost`. `impressionCount` lands as `impressions`, `uniqueImpressionsCount` as
    `reach` (the members a post reached), `clickCount` as `clicks`, `likeCount` (every reaction) as
    `likes`, `commentCount` and `shareCount` (reposts); a count an element leaves out is 0, as on
    `page_daily`. LinkedIn's `engagement` rate isn't kept; views, video views and saves are null.
    A post LinkedIn doesn't return is left out. A batch refused as a bad request is read again post
    by post, as item 3 does. Built from LinkedIn's reference (version 202610), not a real page.
18. **The shared mapping** (`postSnapshotMapping`) now carries `impressions` and LinkedIn's formats
    (`document`, `poll`, `reshare`); a counter a platform doesn't report may be left out of its row
    and lands null. No schema change: every column existed.
19. **The fallback (section 6)**: a 403 on listing posts or reading their statistics is checked
    against the token's scopes by LinkedIn's token introspection. Without `r_organization_social`
    the stream lands nothing and keeps `denied: ["r_organization_social"]` in its cursor, the same
    shape item 4 reads, so the Posts tab's `postAccess` works unchanged and says to sign in with
    LinkedIn again. With the scope in place, or when introspection won't say, the 403 is lost access
    to the page and fails the stream, as `page_daily` does. A 401 still asks for a fresh sign-in.
20. **Post metrics**: LinkedIn is a source of `post_engagements_Nd`, `post_reach_Nd`,
    `posts_measured_Nd` and their per-post forms. It gives impressions, not views, so
    `post_views_Nd` names its sources (Facebook, Instagram, YouTube) and LinkedIn has no post views,
    post engagement rate or views per post. **No post impressions metric**: LinkedIn's post
    impressions and clicks are stored but nothing reads them yet; a `post_impressions_Nd` would be
    a catalog change for its own ADR amendment. `social_posts_published` now counts LinkedIn's
    posts (its `page_daily` is a feed of `wh.social_posts`, item 6).
21. **The Posts tab** lists LinkedIn pages (a post source for hand-set categories, item 10), links
    each post to `linkedin.com/feed/update/<urn>`, names LinkedIn's formats, and offers social
    impressions as an account metric on the timeline where a source reports them.
