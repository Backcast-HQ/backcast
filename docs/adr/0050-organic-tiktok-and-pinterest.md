# 0050. Organic TikTok and Pinterest

- Status: Accepted (2026-12-19)
- Amends: [0022](0022-organic-local-merchant-crm-seo-facts.md) (a new `social_account_daily`
  column, `outbound_clicks`), [0009](0009-semantic-layer-and-query-api.md) (a new catalog metric,
  `social_outbound_clicks`, and `tiktok` and `pinterest` provider entries on the organic social
  bindings), [0010](0010-logins-and-connections.md) (a TikTok account login beside the TikTok
  advertiser login, on the same workspace app).
- Depends on: [0046](0046-facebook-pages-and-instagram.md), which is Proposed. This ADR uses its
  `saves` and `platform_engagements` columns, its `wh.social_reach` table, its rule that a
  platform reporting its follower total by day fills past snapshot days, and its catalog metrics
  `social_saves`, `social_platform_engagements` and `social_reach`. It can be accepted only with
  or after 0046. If 0046 changes those names, this ADR follows.
- Follows [0042](0042-never-blend-sources.md) and [0045](0045-custom-metrics-replace-blends.md):
  TikTok and Pinterest are each their own source, apart from TikTok Ads and Pinterest Ads.
- Date: 2026-12-18

## Context

ADR 0022 made organic social one subject with one set of tables, and said TikTok would follow
"under its own ADR". This is that ADR for organic TikTok,
[#341](https://github.com/Backcast-HQ/backcast/issues/341), and organic Pinterest,
[#342](https://github.com/Backcast-HQ/backcast/issues/342). YouTube fills the tables today;
ADR 0046 adds Facebook Pages and Instagram, and with them the columns and the reach table this ADR
reuses.

Backcast already has a TikTok developer app and a Pinterest developer app as workspace app kinds
(`tiktok`, migration 0037; `pinterest`, migration 0095), with logins for TikTok Ads and Pinterest
Ads. What each platform offers for organic reporting today, from its own docs:

### TikTok: the Accounts API

TikTok's organic reporting for brands is the Accounts API, part of TikTok API for Business, on the
same host and version as the Marketing API Backcast already calls
(`business-api.tiktok.com/open_api/v1.3`).

- **Account by day.** [`/business/get/`](https://business-api.tiktok.com/portal/docs?id=1762228399168514)
  returns, for one TikTok account, a `metrics` array with one object per day: `video_views`,
  `likes`, `comments`, `shares`, `profile_views`, `followers_count` (the total on that date),
  `daily_new_followers`, `daily_lost_followers`, `daily_total_followers` (net change),
  `unique_video_views` ("daily reached audience"), `engaged_audience`, `bio_link_clicks`, and
  profile button clicks (phone, email, address, app download, lead submissions). Beside the daily
  array it returns lifetime levels: `followers_count`, `following_count`, `total_likes`,
  `videos_count`, plus the account's `display_name`, `username` and audience demographics.
- **Days are UTC.** `start_date` and `end_date` are UTC dates, and each day's `date` is "in UTC
  time zone".
- **60 days back, at most.** "The maximum supported look-back period is 60 days." No maximum span
  is documented beyond that, so one request covers the whole window.
- **Latency.** Daily metrics are "Updated in: T + 24-48 hrs (UTC time)"
  ([latency table](https://business-api.tiktok.com/portal/docs?id=1746624508278786)).
- **Views include paid.** "The video view data you obtain from `/business/get/` via the field
  `video_views` represents a total metric, encompassing both organic and paid activities." TikTok
  offers no organic-only split.
- **Likes are gross.** The API's `likes` "does not subtract unlikes", so it can differ from the
  in-app analytics of an account with Advanced Access.
- **Some metrics depend on the account's tier.** TikTok's
  [Accounts API overview](https://business-api.tiktok.com/portal/docs?id=1737944384433218) names
  three tiers: a general (personal) account, an account with Advanced Access (linked to a TikTok
  for Business account or Business Center), and a Verified Business Account. `unique_video_views`,
  `daily_new_followers`, `daily_lost_followers`, `daily_total_followers` and `engaged_audience`
  need Advanced Access or verification; `bio_link_clicks` and the other profile button clicks need
  a Verified Business Account. `video_views`, `likes`, `comments`, `shares`, `profile_views` and
  the daily `followers_count` come from TikTok Studio and are available to every account. The
  response says which tier an account has (`has_advanced_access`, `is_business_account`, scope
  `user.account.type`).
- **No data before Analytics was turned on.** An account owner must post and turn on Analytics in
  the app; days before that aren't returned
  ([FAQ](https://business-api.tiktok.com/portal/docs?id=1776983576127490)).
- **Posts have lifetime counters only.**
  [`/business/video/list/`](https://business-api.tiktok.com/portal/docs?id=1762228421622786)
  lists posts (video, photo and text) with their caption, `create_time`, `media_type`,
  `video_duration`, and lifetime `video_views`, `likes`, `comments`, `shares`, `favorites`,
  `reach` and watch time. Post data "will stop updating 365 days after the post is published", and
  `video_views` there includes paid too.
- **No saves by day.** Favorites exist only per post, as a lifetime counter.
- **Rate limits.** 40 requests a minute per authorized account per endpoint, and 600 a minute for
  all Accounts API endpoints together per app at the Basic level
  ([rate limits](https://business-api.tiktok.com/portal/docs?id=1738084416214017)).

**Authorization is a different flow from the Ads login.** The Accounts API is authorized by the
TikTok account holder, not the advertiser
([authorization](https://business-api.tiktok.com/portal/docs?id=1738083939371009),
[comparison](https://business-api.tiktok.com/portal/docs?id=1766042058952706)):

- The same developer app can do both, once its "TikTok Accounts" permission is turned on. App
  Detail then shows a separate "TikTok account holder authorization URL" on
  `www.tiktok.com/v2/auth/authorize`, beside the advertiser URL Backcast uses today
  (`business-api.tiktok.com/portal/auth`).
- The account holder's code is valid for 10 minutes and is exchanged at
  [`/tt_user/oauth2/token/`](https://business-api.tiktok.com/portal/docs?id=1738084387220481), not
  `/oauth2/access_token/`. The access token lasts one day and is renewed through
  `/tt_user/oauth2/refresh_token/` with a refresh token that lasts one year. Advertiser tokens
  don't expire. The token response names the account (`open_id`), which is the `business_id` every
  Accounts API call takes.
- The account holder redirect URL has its own rules: absolute, `https://`, ending in `/`, no
  query string, no anchor, **no port**, at most 10 per app.
- Since March 20, 2026, a developer must complete TikTok's Accounts API Access Application Form
  before submitting a new app or a scope increase that includes "TikTok Accounts". TikTok lists
  "analyzing TikTok profile and post insights" of owned accounts as an authorized use, and
  creator-discovery products built from aggregated creator data as a prohibited one.
- One grant is one TikTok account. The docs show no way to read an account's insights through an
  advertiser token or a Business Center link.

The [Display API](https://developers.tiktok.com/doc/tiktok-api-v2-get-user-info) on
`developers.tiktok.com` (Login Kit) is TikTok's other organic API. It gives an account's current
follower, like and video counts and each video's lifetime counters, with no daily insights, and
needs a separate app on a separate developer portal.

### Pinterest: API v5 user account analytics

Pinterest's organic reporting is part of the same REST API v5 Backcast reads Pinterest Ads from.
The details below come from Pinterest's
[OpenAPI description](https://github.com/pinterest/api-description) (v5.32.0) and its
[organic reporting guide](https://developers.pinterest.com/docs/analytics-and-reports/organic-reporting/).

- **Account by day.** [`GET /v5/user_account/analytics`](https://developers.pinterest.com/docs/api/v5/user_account-analytics)
  returns `daily_metrics`, one entry per day with a `date`, a `data_status` and a `metrics` map,
  plus `summary_metrics` over the range. Its documented `metric_types` are `IMPRESSION`, `SAVE`,
  `PIN_CLICK`, `OUTBOUND_CLICK` and `ENGAGEMENT`, and a rate for each. It needs only the
  `user_accounts:read` scope.
- **Filters.** `content_type` (`ALL`, `PAID`, `ORGANIC`), `pin_format`, `app_types`, `source`
  (`YOUR_PINS`, `OTHER_PINS`, `ALL`: other people's Pins from the account's claimed website count
  under `OTHER_PINS`), `from_claimed_content`, and `split_field`.
- **Days are UTC.** "Metric report start date (UTC)", and each daily entry's date is
  "Metrics date (UTC)".
- **90 days back, at most.** `start_date` "cannot be more than 90 days back from today" and
  `end_date` no more than 90 days after it, for account and Pin analytics alike. The guide repeats
  it: "90 day look back on organic reporting for user accounts and Pins".
- **Day status.** `data_status` is `READY`, `PROCESSING`, `ESTIMATE`, or one of many
  `BEFORE_…` values (before the business was created, before retention, before the account was
  claimed, and so on).
- **Definitions** ([metrics glossary](https://developers.pinterest.com/docs/analytics-and-reports/metrics-glossary/)):
  impressions are "the number of times your Pins or ads were on screen"; saves "the number of
  times people saved your Pin to a board"; Pin clicks "clicks on your Pin or ad so it opens in
  closeup"; outbound clicks "actions that lead them to a destination off Pinterest"; engagements
  "saves, Pin clicks, outbound clicks, carousel card swipes, secondary creative (collections)
  clicks".
- **No reactions, comments, shares or follows at the account level.** Pin analytics
  (`/pins/{pin_id}/analytics`, scopes `pins:read` and `boards:read`) add `TOTAL_REACTIONS`,
  `TOTAL_COMMENTS`, `USER_FOLLOW` and `PROFILE_VISIT` per Pin per day, and video metrics for video
  Pins. The top-Pins endpoints return at most 50 Pins. The account's follower total comes from
  [`GET /v5/user_account`](https://developers.pinterest.com/docs/api/v5/user_account-get)
  (`follower_count`, as it stands now; `pin_count` counts saved Pins too).
- **Video at the account level is unclear.** The summary example in the spec shows
  `VIDEO_MRC_VIEW` and `VIDEO_V50_WATCH_TIME`, but the account endpoint's documented
  `metric_types` don't list them. Whether a request without `metric_types` returns them by day is
  for the connector PR to find out. The glossary calls total play time minutes, while the spec's
  example value (10031) suggests a smaller unit.
- **Reading a brand's profile through an agency's login.** Pinterest's Business Access lets a
  token user pass `ad_account_id` so "the owner of that ad_account" is the account read, on
  `user_account`, `user_account/analytics` and Pin analytics. Pin analytics need the Admin or
  Analyst role; the account endpoint doesn't name a role.
- **Rate limits** ([rate limits](https://developers.pinterest.com/docs/reference/rate-limits/)):
  analytics endpoints are in the `org_analytics` category, 60 requests a minute per user per app
  at Standard access. Trial access allows 1,000 a day per app in each category.
- **Access.** Trial and Standard access both include Pin analytics
  ([access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/)); Standard
  needs a video of the OAuth flow. Apps registered on or after September 14, 2026 may get
  `PINNER_DATA_ACCESS_DENIED` when reading non-business users' boards or Pins.

## Decision

### Two sources, apart from their ad platforms

Organic TikTok and organic Pinterest are two providers, `tiktok` and `pinterest`, each with its own
connector and connections, apart from `tiktok-ads` and `pinterest-ads`. The bare platform name is
organic and `-ads` is paid, as `youtube` and `instagram` already are. Under ADR 0042 a sourced key
names one of them (`social_video_views@tiktok`, `social_saves@pinterest`). Backcast never adds a
TikTok account's figures to TikTok Ads', never subtracts paid from TikTok's views, and never adds
Pinterest's to Instagram's: a team that wants a number across them builds a custom metric
(ADR 0045). A connection is one TikTok account or one Pinterest profile.

### TikTok

**The login.** No new workspace app kind. A workspace's existing `tiktok` app serves both logins
once its owner turns on the "TikTok Accounts" permission and adds Backcast's account holder
redirect URL in TikTok's developer portal. The TikTok account login is a new OAuth family,
`tiktok-account`, apart from the advertiser family `tiktok`, because everything after the app
differs: the authorize URL, the token endpoint, the token's lifetime (one day, refreshed with a
one-year refresh token, both sealed under ADR 0006), and what the login is (one TikTok account,
keyed by `open_id`, rather than an advertiser user). The app must grant `user.info.basic`,
`user.info.username`, `user.info.stats`, `user.insights`, `user.account.type` and `video.list`.
Nothing else is asked for: not comments, publishing, messaging or `video.insights`.

The callback for this family ends in `/`, because TikTok refuses a redirect URL that doesn't. A
self-hoster's Backcast must be reachable at an `https://` address with no port to sign in. The
setup checklist says so, along with the Accounts API Access Application Form and the scope review
it starts. Cloud's app goes through the same review.

The person who signs in is the TikTok account holder: an agency without the brand's TikTok login
sends the brand a sign-in link. The setup checklist says so. The login lists exactly one account,
its own.

**Account, by day** (`source_tz` `UTC`, from TikTok's docs):

| TikTok field                  | Lands in                                                   |
| ----------------------------- | ---------------------------------------------------------- |
| `video_views`                 | `social_account_daily.video_views` (organic and paid)      |
| `likes`, `comments`, `shares` | `likes`, `comments`, `shares`                              |
| `daily_new_followers`         | `followers_gained`                                         |
| `daily_lost_followers`        | `followers_lost`                                           |
| `bio_link_clicks`             | `outbound_clicks` (new column, below)                      |
| `unique_video_views`          | `wh.social_reach`, `period` `day`                          |
| daily `followers_count`       | `social_account_snapshot.followers` for that day           |
| lifetime `videos_count`       | `social_account_snapshot.posts`, dated the day read        |
| `display_name`, `username`    | `wh.social_accounts` `name`, `handle`; `open_id` is the id |

Tier rules decide null against 0. The connector reads `has_advanced_access` and
`is_business_account` on every run. Without Advanced Access or verification, `followers_gained`,
`followers_lost` and the reach row aren't written; without verification, `outbound_clicks` is null.
Whatever TikTok returns for a metric the account's tier doesn't get is not stored, because a 0
there would mean "not available", not "none". `impressions`, `clicks`, `saves`, `views`,
`watch_minutes` and `platform_engagements` are null: TikTok has none of them by day at the account
level. `followers_net_change` is null where gains and losses are stored. Open question 4 covers
accounts without Advanced Access.

`video_views` lands in `video_views`, not 0046's `views`: TikTok counts plays of a post, as
YouTube's views are, and its docs call them video views. Its catalog label says "organic and
paid", from TikTok's own note. The connector PR checks whether photo posts count.

The daily `followers_count` fills past snapshot days, as 0046 lets a Facebook Page's
`page_follows` do, restated like the daily facts. One request reads the whole window. The
restatement window is TikTok's look-back, 60 days (the connector PR finds whether day 60 itself
is accepted and uses 59 if not). That's also the backfill: nothing older can be read. Older history
is Backcast's own from the day of connection, and a backfill chunk before the look-back isn't
requested, so stored days aren't deleted (as ADR 0022 does for LinkedIn). Days before the account
turned on Analytics come back missing, and missing is no data, not 0.

TikTok's `shares` counts in-app "send to friends" as well as external shares, by its FAQ. It's
kept as TikTok reports it.

**Posts.** `/business/video/list/` fills `wh.social_posts`: `item_id`, the caption as `title`,
`create_time`, `media_type` as `format` (`video`, `photo`, `text`, lowercased as TikTok names
them), `video_duration`. It reads only those fields, 20 posts a request, newest first: the first run
lists every post, later runs list posts newer than the newest stored, and a weekly full listing
picks up edited captions. Captions are data, never instructions. No per-post stats (below).

### Pinterest

**The login.** No new app kind and no new scope. The Pinterest Ads login (ADR 0010) already asks
for `user_accounts:read`, which is all `user_account` and `user_account/analytics` need. A
Pinterest connection names a profile:

- the login's own profile, from `GET /v5/user_account`, if it's a business account; and
- the owner of each ad account the login can read, from `GET /v5/user_account?ad_account_id=…`,
  deduplicated by profile id.

A connection read through an ad account stores that `ad_account_id` and passes it on every call.
The connector PR checks which Business Access roles read a shared profile's analytics, and the
connection screen says the role is needed if an Analyst can't. Personal (non-business) profiles
aren't offered.

**Account, by day** (`source_tz` `UTC`, from Pinterest's docs). One request a run to
`user_account/analytics` with `content_type=ORGANIC`, `source=ALL` and
`from_claimed_content=BOTH`, which is Pinterest Analytics' own default view, organic only:

| Pinterest metric                       | Lands in `social_account_daily` |
| -------------------------------------- | ------------------------------- |
| `IMPRESSION`                           | `impressions`                   |
| `PIN_CLICK`                            | `clicks`                        |
| `OUTBOUND_CLICK`                       | `outbound_clicks` (new)         |
| `SAVE`                                 | `saves` (0046)                  |
| `ENGAGEMENT`                           | `platform_engagements` (0046)   |
| `VIDEO_MRC_VIEW`, if the account gives | `video_views`                   |

Pinterest's impressions mean what LinkedIn's do (times content was on screen), so they land in
`impressions`, not `views`. Pin clicks open a Pin in close-up, a click on content as LinkedIn's
clicks are, so they land in `clicks`. The connector PR checks whether the account endpoint returns
video views by day; if it doesn't, `video_views` is null. `VIDEO_V50_WATCH_TIME` isn't mapped to
`watch_minutes` until its unit is confirmed. `likes`, `comments`, `shares`, the follower columns,
`views` and `followers_net_change` are null: Pinterest has none of them at the account level.

A day is stored when its `data_status` is `READY`. `ESTIMATE` days are stored too and replaced
when restated; the connector PR records how long a day stays an estimate. `PROCESSING` and every
`BEFORE_…` status write no row, which is no data, not 0. Restatement is ADR 0002's 60-day default;
backfill is 90 days, Pinterest's limit (89 if today minus 90 is refused). Older history is
Backcast's own from the day of connection, as for TikTok.

`follower_count` from `user_account` lands in `social_account_snapshot.followers`, dated the day
read, never backfilled. `posts` is null: `pin_count` counts saved Pins too, so it isn't the number
of Pins the profile published. The profile's `business_name` (or `username`) and `username` land
in `wh.social_accounts`; its id is `account_id`.

Pins aren't loaded into `wh.social_posts` yet: listing them needs `pins:read`, a new scope on
every Pinterest Ads grant, and nothing reads them until the per-post ADR (open question 6).

### Warehouse changes

All in the `wh` contract, through one migration with up and down tests:

- **`wh.social_account_daily` gains `outbound_clicks bigint`**, nullable, with a `>= 0` check:
  clicks that take a person off the platform to a link the account set (a Pin's destination, a
  TikTok profile's bio link). YouTube, LinkedIn, Facebook Pages and Instagram leave it null.
  It's apart from `clicks`, which stays on-platform clicks on content.
- **Nothing else is new here.** `saves`, `platform_engagements`, `views` and `wh.social_reach` come
  from 0046. Neither connector writes `social_post_daily` or `social_traffic_daily`.
- Both connectors write through the existing month partitions (`ensure_month_partitions` before
  each window) and delete-and-insert over their window. `wh.social_reach` rows for TikTok are
  `day` rows only, restated with the daily facts.

### Catalog

| Metric                   | Kind | Direction |
| ------------------------ | ---- | --------- |
| `social_outbound_clicks` | sum  | up        |

Bindings gain `tiktok` and `pinterest` provider entries wherever their columns are reported:

| Metric                                                | `tiktok` | `pinterest`     |
| ----------------------------------------------------- | -------- | --------------- |
| `social_video_views`                                  | yes      | if reported (§) |
| `social_likes`, `social_comments`, `social_shares`    | yes      | no              |
| `social_engagements`                                  | yes      | no              |
| `social_impressions`, `social_clicks`                 | no       | yes             |
| `social_engagement_rate`                              | no       | no              |
| `social_saves`, `social_platform_engagements`         | no       | yes             |
| `social_outbound_clicks`                              | yes      | yes             |
| `social_reach`                                        | yes      | no              |
| `followers_gained`, `followers_lost`, `net_followers` | yes      | no              |
| `followers`                                           | yes      | yes             |

§ Only if the connector PR finds account-level video views.

`social_engagements` for TikTok is likes, comments and shares (no saves by day), so it compares
with YouTube's. Pinterest has no reactions, comments or shares by day, so it has no
`social_engagements` rather than an undercount, as 0046 decides for Facebook Pages; its
`social_platform_engagements` is Pinterest's own figure. `social_engagement_rate` binds for
neither: TikTok has no impressions, and Pinterest has no `social_engagements`. A team that wants
Pinterest's own engagement rate builds it as a custom metric over `social_platform_engagements` and
`social_impressions`, both from `pinterest` (ADR 0045). `social_reach` for TikTok follows 0046's
rule: it answers only where a result row covers one stored day for one account. The catalog
labels `social_video_views@tiktok` "organic and paid" and `social_outbound_clicks@tiktok` "bio link
clicks".

### Posts and Pins aren't efforts

TikTok posts and Pins aren't discovered as efforts, as ADR 0022's settled answer 5 holds for
videos. A brand posts to TikTok daily and pins far more often. A Spark Ad or promoted Pin is
already an effort through its ad campaign. A person can link a TikTok post to an effort once
`effort_links.object_type` gains `social_post` with its UI.

### Left out

- **Per-post and per-Pin stats.** TikTok gives lifetime counters only. Pinterest gives daily Pin
  stats over 90 days, but only for Pins named in the request or the top 50. Both wait for the
  per-post ADR that ADR 0022's settled answer 8 calls for.
- **Demographics and audience activity.** TikTok's follower ages, genders, countries and cities
  and its hourly activity, and Pinterest's audience insights: distributions with a 100-follower
  floor, not what reports compare over time, and closer to personal data than counts.
- **Unique counts other than reach.** TikTok's `engaged_audience`, and Pinterest's total, engaged
  and monthly audiences and `monthly_views`. They aren't additive.
- **TikTok `profile_views` and profile button clicks** (phone, email, address, app download, lead
  submissions); **Pinterest's split by source, format or device.** Each is a column or a
  breakdown later, when a report asks.
- **Comments and their text, mentions, messages and publishing.** Backcast reads counts only. No
  commenter, follower or viewer identity is read or stored.
- **TikTok's Display API** (below) and **Pinterest's `/businesses/{business_id}/analytics`**,
  which reports ad spend across a business's ad accounts, not organic.

## Consequences

- Two connectors fill the existing tables with one new column and one new metric. With 0046's
  columns and reach table, every organic social platform so far fits without another table.
- **History is short.** TikTok returns 60 days and Pinterest 90, so a brand's organic history in
  Backcast starts at most that far back, and grows from the day it's connected. The connection
  screen and docs say so, and urge connecting early.
- TikTok's views include paid, by TikTok's design. The label says so; Backcast doesn't try to
  separate them.
- TikTok's richer figures (reach, follower gains and losses, bio link clicks) exist only for
  accounts with Advanced Access or verification. A general account gets views, engagement and its
  follower total. That's TikTok's line, shown on the connection.
- A Pinterest connection needs no new consent: every existing Pinterest Ads grant can list
  profiles now.
- A TikTok connection needs the account holder to sign in, a TikTok developer app with the
  Accounts permission (after TikTok's application form), and a Backcast reachable without a port.
  That's the hardest setup of any connector so far, and the setup checklist has to say it plainly.
- TikTok's one-day access tokens mean a refresh before most runs; a refresh token unused for a
  year expires and the login needs a fresh sign-in, which the connection shows.
- Rate limits are not a concern at one request a run per account for each platform, plus TikTok's
  post listing.
- No PRO code is involved.

## Alternatives considered

- **TikTok's Display API (Login Kit).** It reads current follower, like and video counts and each
  video's lifetime counters, with no daily account insights, so every daily figure would be a
  difference of snapshots. It needs a second app on a second developer portal and its own review.
  The Accounts API gives true daily figures from the app Backcast already uses.
- **A new workspace app kind for TikTok accounts.** The same TikTok app holds both permissions;
  only the sign-in differs. A second kind would make a team enter the same app ID and secret
  twice. A second OAuth family keeps the flows apart without that.
- **Reading TikTok organic through the advertiser token or a Business Center.** Not documented for
  insights; the Accounts API names the account holder as the one who authorizes.
- **Landing TikTok's views in 0046's `views`.** TikTok counts plays, not displays, and calls them
  video views; `video_views` keeps them beside YouTube's.
- **Subtracting TikTok Ads' video views to get organic.** That combines two sources, which ADR
  0042 forbids, and TikTok's paid and profile views aren't counted on the same basis.
- **Pinterest `content_type=ALL`.** It would count promoted activity that Pinterest Ads already
  reports.
- **Putting Pinterest's outbound clicks in `clicks`.** `clicks` means clicks on content across
  platforms; outbound clicks are the traffic a commerce brand wants from Pinterest, and they'd be
  lost in a sum with close-ups.
- **Per-Pin daily stats summed into the account's day.** Pinterest returns Pin stats only for
  named Pins or the top 50, so a sum would undercount; the account endpoint is the uncapped total,
  which ADR 0022 says wins.

## Open questions

Settled when accepted: the maintainer took every recommended answer below on December 19, 2026.
The connector PRs make the checks these answers call for.

1. **One outbound clicks column for both.** Should TikTok's bio link clicks share
   `outbound_clicks` with Pinterest's outbound clicks, defined as clicks off the platform to a
   link the account set, or stay out until a report asks? _Recommended:_ share it. Each is still
   its own source under ADR 0042, and it's the off-platform traffic figure brands ask for from
   both.
2. **TikTok views that include paid.** Store `video_views` labeled "organic and paid", or leave
   TikTok's views out because they aren't organic only? _Recommended:_ store and label them. It's
   the figure TikTok Studio shows the brand, and a team can set it beside
   `video_views@tiktok-ads` in a custom metric if it wants.
3. **Pinterest's scope of Pins.** Count all organic activity on the profile's Pins and Pins from
   its claimed website (`source=ALL`, `from_claimed_content=BOTH`), or only Pins the profile
   published (`YOUR_PINS`)? _Recommended:_ all, as Pinterest Analytics shows by default; a split
   by source can come later as a breakdown.
4. **TikTok followers without Advanced Access.** Such accounts get a daily follower total but no
   gains or losses. Derive `followers_net_change` from one day's total to the next, as 0046 falls
   back to for Facebook, or leave net followers empty? _Recommended:_ derive it, only between two
   consecutive stored days, so `net_followers` works for every TikTok account and gains and losses
   stay null.
5. **Pinterest profiles through shared ad accounts.** Offer the owners of ad accounts the login
   can read as connectable profiles, or only the login's own profile? _Recommended:_ offer both.
   It's how agencies work in Pinterest, and Business Access is Pinterest's documented way.
6. **Pins as posts.** Add `pins:read` to the Pinterest login now so Pins land in
   `wh.social_posts`, or wait for the per-post ADR? _Recommended:_ wait. It would make every
   Pinterest Ads grant re-consent for data nothing reads yet.

## Amended at build

Built as a stack: migration `0114_social_outbound_clicks`, the `@backcast/connector-tiktok` and
`@backcast/connector-pinterest` connectors, their warehouse mappings and catalog bindings, and the
connect flow in the app, labeled Beta. The build settled what the decision left open this way:

1. **Warehouse.** As decided: `wh.social_account_daily.outbound_clicks bigint`, nullable, with a
   `>= 0` check, in one migration with up and down tests. Days already stored keep their values
   and have it null. The YouTube, LinkedIn, Facebook Pages and Instagram mappings don't name it,
   so it stays null on their rows.
2. **Connectors, unrecorded.** No TikTok account or Pinterest business profile was available, so
   both connectors' fixtures are built by hand from the platforms' references with made-up ids,
   names and figures, and every point the references leave open is listed in
   `packages/connectors/{tiktok,pinterest}/test/fixtures/README.md` for a recording from a real
   account to confirm. The checks the decision asks the connector PR to make (whether day 60 and
   day 90 are accepted, whether photo posts count in TikTok's views, whether Pinterest's account
   endpoint gives video views by day, how long a Pinterest day stays an estimate, which Business
   Access roles read a shared profile) wait on that recording; until then both are labeled Beta.
3. **Look-back, the safe bound.** Without that check, the oldest day either connector asks for is
   one short of the platform's documented limit: TikTok's account days re-read 58 days ending
   yesterday, and ask for the day before too (for the follower change), so the oldest is 59 days
   back; Pinterest backfills 89 days. That's also each one's backfill: TikTok's streams have no
   backfill beyond their window, and stored days older than it are never re-read or deleted.
4. **TikTok streams.** `account_daily` (the daily facts, with posts riding on each publish day's
   row for `wh.social_posts`), `account_followers` (the daily follower total into past snapshot
   days, and today's row with the lifetime follower and post counts and the names) and `reach_day`
   (`unique_video_views` as `day` rows), each its own request: one stream per table. Every
   request asks for the tier flags (`has_advanced_access`, `is_business_account`), as the decision
   says; flags TikTok leaves out are read as the general tier, so nothing tier-bound is stored by
   mistake. `posts` on the snapshot is set only on the day read: the next run restates that day
   from the daily totals, so it holds only on the newest row (nothing reads it yet).
5. **TikTok's login.** The token exchange and refresh live in the connector
   (`exchangeAuthCode`, `refreshAccessToken`), at `/tt_user/oauth2/token/` and
   `/tt_user/oauth2/refresh_token/` with a JSON body of `client_id`, `client_secret` and the grant.
   Credentials are the app's id and secret, the refresh and access tokens, and the `open_id`, which
   keys the login. A pasted refresh token is traded first, and the refresh names the account. A
   connection's config is `businessId`, refused when it isn't the login's own account.
6. **Posts.** TikTok's post list keeps its place in the stream's cursor: the newest post's
   `create_time` and the day of the last whole listing, which runs again after 7 days. With no day
   in a read to carry the posts, the cursor isn't advanced. `media_type` is lowercased; one that
   isn't a plain word is stored as no format.
7. **Pinterest.** Streams `profile_daily` and `profile_followers`. A profile read through an ad
   account carries that `adAccountId` in its config (as the account's `parentId` in discovery),
   and every read checks the ad account's owner is still the connection's profile. No
   `metric_types` is sent, so `VIDEO_MRC_VIEW` is landed in `video_views` wherever a day carries
   it; `READY` and `ESTIMATE` days are stored, and the others counted in the log.
8. **Mappings.** `packages/warehouse/src/mappings/tiktok.ts` and `pinterest.ts`, as the tables in
   the decision say. TikTok's posts are a derived feed of `account_daily` into `wh.social_posts`.
   The shared reach mapping takes a provider's account id shape, so TikTok's `open_id` (not
   digits, as Meta's are) lands in `wh.social_reach`. The worker syncs both.
9. **Catalog.** `social_outbound_clicks` (sum, up) beside `social_clicks`, and the bindings' table
   as decided. Pinterest landing in the social tables would have made it a source of every column
   no `sources` entry narrowed, so likes, `followers_gained` and `net_followers` now name their
   sources too (Pinterest has none). Pinterest's video views aren't bound (§): unconfirmed.
   `social_posts_published` reads `wh.social_posts`, so TikTok is one of its sources too; the post
   snapshot metrics of ADR 0052 aren't TikTok's (no per-post stats, as decided).
10. **Labels by source.** The catalog gains `SOURCE_LABELS`, what a metric is from one source
    where that source counts it its own way: `social_video_views@tiktok` "organic and paid" and
    `social_outbound_clicks@tiktok` "bio link clicks". The app shows it after the metric's name
    ("Social video views (organic and paid) · TikTok"), and the metric reference as a note. It's a
    label, not a new metric: the query API's answers don't change.
11. **The app.** Both connect from a brand's connections and from Integrations, labeled Beta. The
    OAuth family `tiktok-account` signs in through the `tiktok` app kind (`appKindOf`), at
    `www.tiktok.com/v2/auth/authorize/` with the app id as `client_key` and the six scopes. Its
    callback is `/api/connect/callback/tiktok-account/`, ending in `/` as TikTok requires; Next
    answers the route without the slash, so that request is redirected (308, query kept) to it.
    The TikTok row on Integrations shows this second redirect URL beside the advertiser one, and,
    until a TikTok login works, that TikTok needs the TikTok Accounts permission, as LinkedIn Pages'
    row does. Organic Pinterest asks for exactly Pinterest Ads' scopes through the same app. Both
    rows now carry the platform's mark. The e2e stand-ins are in `lib/e2e-google.ts`; the
    Integrations row count is unchanged (rows are app kinds, and both already had one).
