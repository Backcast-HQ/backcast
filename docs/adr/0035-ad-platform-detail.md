# 0035. Ad platform detail below the campaign

- Status: Accepted (2026-12-12)
- Amends: [0002](0002-warehouse.md) (ad re-cuts below the campaign, more columns on the campaign
  facts, and the first period table for reach), [0009](0009-semantic-layer-and-query-api.md) (`ad.`
  dimensions, dimensions read through a names table, and period measures),
  [0023](0023-paid-ad-engagement.md) (Google and Meta fill the engagement and video counts) and
  [0032](0032-breakdowns-and-landed-metrics.md) (LinkedIn's landing page clicks count as link
  clicks). Adds to the metric catalog ([0004](0004-core-data-model.md)) and one optional field to
  the connector SDK's stream definition (`everyHours`).
- Date: 2026-12-11
- Issue: [#185](https://github.com/Backcast-HQ/backcast/issues/185)

## Context

Backcast lands every ad platform at one level: campaign totals per day
(`wh.ad_campaign_daily`) and conversions per campaign, day and action
(`wh.ad_conversion_action_daily`). Agencies report below that every week: which ad set is
spending, which ad's creative works, what people actually searched, phone against desktop, which
page an ad sends people to, how many people an ad reached and how often. None of it can be asked
of Backcast today, and much of it is in the platforms' APIs for a few more requests.

The ad platforms Backcast connects are Google Ads, Meta Ads, TikTok Ads, LinkedIn Ads and Choozle.
This ADR covers all five. Platforms not connected yet (Microsoft Ads, Pinterest, Snapchat) are out
of scope; each takes the same tables when it arrives.

### What Signal does

Signal, the maintainer's current app, stores each platform at several grains, each a re-cut of the
campaign grain with the same or fewer measures:

- **Google Ads:** campaign (cost, impressions, clicks, conversions and value, all conversions and
  value, cart revenue, engagements), ad group (with Performance Max asset groups), ad (id, name,
  type), device, landing page (`landing_page_view`), conversion action, and conversion action by ad
  group.
- **Meta:** campaign (cost, impressions, clicks, purchases and value, appointments, leads, link
  clicks, engagements), ad set, ad (with the creative's ad format), device, landing page (the link
  read off each ad's creative, summed by page), conversion action, conversion action by ad, and
  reach at a Monday-to-Sunday week for each campaign and for the whole account, with frequency per
  row, never summed across weeks.
- **TikTok:** campaign, ad group and ad, with video views (plays, 2-second, 6-second, 100%),
  likes, comments, shares, follows, purchases and value. Reach is left out: Signal had nowhere to
  keep a non-additive count.
- **LinkedIn:** campaign, with campaign group, objective, landing page clicks, conversions and
  value, leads, engagements and video views.
- **Choozle:** ad group (line item), with post-click and post-view conversions.
- **Not in Signal:** Google keywords and search terms, video watch depth outside TikTok, and reach
  on any platform but Meta.

### What the APIs give

- **Google Ads** (GAQL over `searchStream`): `ad_group` and `asset_group` (Performance Max has
  asset groups, not ad groups), `ad_group_ad` (`ad.type`, `ad.name`, `ad.final_urls`, a responsive
  search ad's headlines), `segments.device`, `keyword_view` with `ad_group_criterion.keyword.text`
  and `match_type`, and `search_term_view` with `segments.search_term_match_type`. Metrics include
  `all_conversions`, `view_through_conversions`, `engagements`, `video_trueview_views`, the video
  quartile rates (`video_quartile_p25_rate` to `p100`, shares of impressions, not counts) and cart
  data `revenue_micros`. The search term report omits terms too rare to show, for privacy.
- **Meta** (Insights): `level=adset` and `level=ad` with names; `breakdowns=impression_device`;
  video counts (`video_p25_watched_actions` to `p100`, `video_thruplay_watched_actions`,
  `video_continuous_2_sec_watched_actions`, and the `video_view` action, Ads Manager's "3-second
  video plays"); `reach` over any range with `time_increment` set to the range's length. The
  creative's format and link come from the `ads` edge, not Insights.
- **TikTok** (Reporting `report/integrated/get`): `AUCTION_ADGROUP` and `AUCTION_AD` levels;
  `video_play_actions`, `video_watched_2s`, `video_watched_6s` and `video_views_p25` to `p100`;
  `reach` for a range when the request has no day dimension. An ad's format and landing page come
  from `ad/get`.
- **LinkedIn** (`adAnalytics`): the statistics finder with `pivots=List(CAMPAIGN,CREATIVE)`, so
  each element names its campaign as well as its creative; `approximateMemberReach` with
  `timeGranularity=ALL` over a range; `videoFirstQuartileCompletions`, `videoMidpointCompletions`,
  `videoThirdQuartileCompletions` and `videoCompletions`; `landingPageClicks`. Creatives' names
  and statuses come from the creatives finder, campaign groups from `adCampaignGroups`. At most 20
  fields a request. A sponsored post (an image, video, carousel, article or document ad, most of
  LinkedIn's spend) keeps its landing page on the post, not the creative, so the finder has none for
  it. The creative's `metadata` gives the post's own landing page and ad format
  (`GET /rest/adAccounts/{id}/creatives/{urn}?fields=id,metadata`, from API version 202610, a
  single-creative read only), under the `r_ads` scope the connector already asks for. The Posts API
  would need `r_organization_social` and a company page role on each advertiser's page
  ([Posts API, Permissions](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2026-10#permissions)),
  so it isn't used: no new scope, and no connection has to reconnect
  ([Retrieve creative metadata](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/account-structure/create-and-manage-creatives?view=li-lms-2026-10#retrieve-creative-metadata)).
- **Choozle**: the report Backcast already reads is one row per ad group and day; the connector
  sums it to campaigns today and throws the ad group away.

## Decision

Backcast lands each platform's detail below the campaign as re-cuts of the campaign facts (ADR
0002), adds the campaign-level counts the platforms report and Backcast drops, and lands reach at
the platform's own week and month. The semantic layer gains `ad.` dimensions over the re-cuts and
period measures over reach.

### Levels and their names

Facts carry ids only; names live in dimension tables, as campaigns' do, so a rename shows on all
history. Every table here carries `workspace_id` and `connection_id`, with `workspace_isolation`
and `system_all` policies (ADR 0001, 0018).

| Table            | Key (after workspace and connection) | Columns                                                                |
| ---------------- | ------------------------------------ | ---------------------------------------------------------------------- |
| `wh.ad_groups`   | `ad_group_id`                        | `campaign_id`, `name`, `status`, `ad_group_type`                       |
| `wh.ads`         | `ad_id`                              | `campaign_id`, `ad_group_id`, `name`, `status`, `ad_type`, `final_url` |
| `wh.ad_keywords` | `ad_group_id`, `criterion_id`        | `campaign_id`, `text`, `match_type`, `status`                          |

- **An ad group** is Google's ad group or Performance Max asset group (`ad_group_type`
  `ASSET_GROUP`, so the two never share an id), Meta's ad set, TikTok's ad group and Choozle's ad
  group (line item). LinkedIn has no level between campaign and creative.
- **An ad** is Google's ad group ad, Meta's ad, TikTok's ad and LinkedIn's creative. An ad with no
  name of its own (most Google search ads) is named by its first headline, else by its type and id
  ("Responsive search ad 123"), so it never shows blank.
- **`ad_type`** is the platform's own word where it has one: Google's `ad.type`
  (`RESPONSIVE_SEARCH_AD`) and TikTok's `ad_format` (`SINGLE_VIDEO`). LinkedIn's is
  `SINGLE_IMAGE`, `VIDEO`, `CAROUSEL`, `TEXT_AD`, `SPOTLIGHT` or `OTHER`, read off the post's own
  format in the creative's metadata (`adFormat`, such as `SPONSORED_VIDEO`, by the word it carries,
  since LinkedIn publishes no list); where a creative's metadata hasn't been read, off the content
  the creative carries (`textAd`, `spotlight`, `videoAd`), else off its campaign's format. The
  campaign fallback is the gap: a single image campaign can hold article or document posts, which
  show as single image until their metadata is read. Meta's creative has no single type, so its format is derived from the
  creative, as Ads Manager shows it: `CAROUSEL` (child attachments), `COLLECTION`, `DYNAMIC` (an
  asset feed), `VIDEO`, `IMAGE`, else `OTHER`. Values are shown as words ("Responsive search
  ad"), stored as the code.
- **`final_url`** is the page the ad sends people to: Google's first `final_urls`, Meta's
  creative link (link data, then the video's call to action, then the asset feed's first website
  URL, as Signal reads it), TikTok's `landing_page_url`, LinkedIn's creative landing page. It is
  stored without its query string and fragment, with a lowercase host: UTMs and click ids are
  noise for a page breakdown and can carry an email address or other personal data. An ad with no
  link (a Shopping product ad, a lead form) has none.
- **LinkedIn's campaign group** lands on `wh.ad_campaigns` as a new `campaign_group` column, its
  name, read once per sync.

### New re-cuts of the campaign facts

Each is a re-cut of `wh.ad_campaign_daily` (ADR 0002): the same spend cut finer, never summed
with the totals, partitioned by month, restated over its stream's window, with `source_tz` and
`currency` as on the totals. Every one carries `campaign_id`, so custom dimensions (ADR 0014) and
`campaign_name` split them too. A column that can be null (an ad's group on LinkedIn, Google's ad
group actions with no ad) sits in a unique key with nulls not distinct, as `wh.web_geo_daily`'s
does (ADR 0031), not a primary key.

In the connector SDK each is a stream with `cutOf` its platform's campaign stream, and its
measures a subset of the base's: so the campaign streams' `measures` first gain the new columns
(video counts, all conversions) they carry. The action re-cuts are `cutOf` the platform's
campaign actions stream (Meta's, TikTok's, LinkedIn's and Choozle's are not re-cuts themselves, so
the SDK allows it), except Google's ad group actions, which are `cutOf`
`campaign_performance_daily` with its `conversions` and `conversionsValue`, because Google's
`conversion_action_daily` is already a re-cut.

| Table                       | Grain (per day)                             | Measures                       | Platforms                                                     |
| --------------------------- | ------------------------------------------- | ------------------------------ | ------------------------------------------------------------- |
| `wh.ad_group_daily`         | campaign, ad group                          | core, video                    | Google (ad and asset groups), Meta, TikTok, Choozle           |
| `wh.ad_daily`               | campaign, ad group, ad                      | core, video                    | Google, Meta, TikTok, LinkedIn                                |
| `wh.ad_device_daily`        | campaign, device                            | core                           | Google, Meta                                                  |
| `wh.ad_keyword_daily`       | campaign, ad group, keyword                 | core                           | Google                                                        |
| `wh.ad_search_term_daily`   | campaign, ad group, search term, match type | core, `folded`                 | Google                                                        |
| `wh.ad_detail_action_daily` | campaign, ad group, ad, action              | conversions, conversions value | Meta, TikTok, LinkedIn (by ad); Google, Choozle (by ad group) |
| `wh.ad_device_action_daily` | campaign, device, action                    | conversions, conversions value | Meta                                                          |

- **Core measures:** `impressions`, `clicks`, `spend`, and where the platform has them on that
  level, `conversions`, `conversions_value`, `all_conversions`, `all_conversions_value` (Google's
  primary and all actions) and `video_views`, except on keywords and search terms, which are
  Search only, where no platform reports video. **Video:** the watch-depth columns below. A column
  the platform doesn't report is null, never 0, as on the totals.
- **Device** is one of `MOBILE`, `DESKTOP`, `TABLET`, `CONNECTED_TV`, `OTHER`, Google's
  `segments.device` names. Meta's `impression_device` maps into them: phones (`iphone`,
  `android_smartphone`, `ipod`) are `MOBILE`, tablets (`ipad`, `android_tablet`) `TABLET`,
  `desktop` `DESKTOP`, anything else `OTHER`. TikTok, LinkedIn and Choozle report no device on
  their ad reports and answer null.
- **Keywords** are Google's keyword criteria with their match type (`EXACT`, `PHRASE`, `BROAD`),
  Search campaigns only. A keyword's quality score is a value of today, not a daily fact, and isn't
  stored.
- **Search terms** are what people searched, with the match type of the keyword that matched
  (`segments.search_term_match_type`: `EXACT`, `NEAR_EXACT`, `PHRASE`, `NEAR_PHRASE`, `BROAD`,
  `PERFORMANCE_MAX`). Performance Max's search terms come from Google's campaign-level search
  term report for it, at campaign grain (`ad_group_id` null) with match type `PERFORMANCE_MAX`;
  the connector PR checks that report against v26 before relying on it, and if v26 lacks it,
  lands none and the docs say so. The report is large, so each ad group's day keeps its top 200 terms by
  spend and its top 200 by impressions, and folds the rest into one `(other)` row (`folded`), as
  Search Console's queries do (ADR 0032). Google itself omits rare terms. So, as in Google Ads'
  own report, a range's search terms add up to less than its totals; the docs say so.
- **Detail actions** hold Meta's, TikTok's and LinkedIn's conversion actions per ad (LinkedIn's
  conversion fields with `pivot=CREATIVE`), and Google's and Choozle's per ad group (Google's
  `segments.conversion_action` on `ad_group`; Choozle's post-click and post-view pixels, already
  in the report it reads), with `ad_id` null, classified exactly as the campaign actions are (ADR
  0016, 0032). So a brand's chosen purchase and lead actions split by ad group on every platform
  with ad groups, and by ad on Meta, TikTok and LinkedIn. Google's ad groups and ads also carry
  their own primary and all conversions.
- **Device actions** hold Meta's conversion actions per campaign, device and action, from the
  device request itself (`actions` and `action_values` with the `impression_device` breakdown),
  so Meta's purchases, leads and the other ADR 0032 actions split by device as Google's
  conversions do.
- **Landing page** has no table of its own. It is the ad's `final_url`, read off `wh.ads` for the
  ad re-cut's rows, so every platform with ads answers it the same way and it costs no request.
  Signal reads Google's `landing_page_view` instead; the two differ only where a keyword sets its
  own final URL, which is rare, and ours also covers Meta, TikTok and LinkedIn without a second
  report. An ad's URL is its current one: editing it moves the ad's history, as a rename does.
- **Performance Max** has asset groups and no ads or keywords, and its search terms are reported
  without ad groups and only in part. So the ad and keyword re-cuts hold less spend than the totals
  for an account that runs it, as do smart and hotel campaigns, and the search term re-cut less
  still. That is what Google's own reports show, and the docs say so.

### More on the campaign facts

New nullable columns on `wh.ad_campaign_daily`, null where the platform doesn't report them
(ADR 0023):

| Column                       | Google                       | Meta                                     | TikTok                | LinkedIn                                               |
| ---------------------------- | ---------------------------- | ---------------------------------------- | --------------------- | ------------------------------------------------------ |
| `all_conversions`, `_value`  | `all_conversions`, `_value`  |                                          |                       |                                                        |
| `view_through_conversions`   | `view_through_conversions`   |                                          |                       |                                                        |
| `cart_revenue`               | `revenue_micros` (cart data) |                                          |                       |                                                        |
| `link_clicks`                |                              |                                          |                       | `landingPageClicks`                                    |
| `video_views_2s`             |                              | `video_continuous_2_sec_watched_actions` | `video_watched_2s`    |                                                        |
| `video_views_6s`             |                              |                                          | `video_watched_6s`    |                                                        |
| `video_thruplays`            |                              | `video_thruplay_watched_actions`         |                       |                                                        |
| `video_p25` ... `video_p100` | quartile rate × impressions  | `video_p25_watched_actions` ...          | `video_views_p25` ... | `videoFirstQuartileCompletions` ... `videoCompletions` |

Existing columns Google and Meta now fill (ADR 0023 left them null):

- `video_views`: Google's `video_trueview_views`; Meta's `video_view` entry of `actions` (3-second
  plays, what Ads Manager calls video plays), read on the campaign insights request itself. The
  same type also lands as a `DEFAULT` row in the campaign actions; no binding reads that row, so
  it's never counted twice.
- `engagements`: Google's `engagements`. Meta's stays null: its `post_engagement` is a different
  act and is ADR 0032's `post_engagements`.
- Google answers 0, not "not reported", for video counts and engagements on campaigns that can't
  serve video or engagement ads, and a 0 would drag down every paired rate. So Google's mapping
  keeps them only for the campaign types that serve video (`VIDEO`, `DEMAND_GEN`, `DISPLAY`,
  `PERFORMANCE_MAX`) and leaves them null on Search, Shopping and the rest, on the totals and on
  every re-cut.

Notes:

- Google reports video quartiles as shares of impressions, not counts. The warehouse stores the
  share times the row's impressions, as Search Console's position is stored weighted (ADR 0032),
  so a quartile over any range divides back to exactly what Google shows. The columns are numeric
  for that reason; every other platform's are whole counts.
- Google's `metrics.revenue_micros` is cart data revenue, from conversions with cart data. It
  never adds into `revenue` (Shopify is the ground truth for sales) or `ad_conversion_value`.
- LinkedIn's `landingPageClicks` and TikTok's 2-second, 6-second and 100% counts have been landed
  in raw all along. The migration fills their history from raw, as ADR 0023's did, with no call to
  either platform. TikTok's 25%, 50% and 75% counts fill on its next backfill.

### Reach and frequency at the platform's period

Reach counts people, so a week's isn't the sum of its days nor a month's the sum of its weeks (ADR
0002). It lands in a period table, the first in the warehouse:

`wh.ad_reach` (per connection): `period` (`week` or `month`), `period_start` (a Monday, or the
1st), `campaign_id` (null for the whole account), `source_tz`, `reach`, `impressions` (the same
period's, so frequency pairs on one row), `run_id`. One row per connection, period, start and
campaign, nulls not distinct. It's partitioned by month on `period_start` like the fact tables,
though a few rows per campaign a month don't need it for size: retention drops whole month
partitions (`pg_inherits`), the load creates partitions as it does for facts, and a connection's
purge works the same way. A week is stored in its start's month, so a week that straddles the
retention floor goes when its start month does. In `raw`, an account row's `campaignId` is `""`
(a key column can't be left out), which the mapping lands as null.

- **Streams.** A stream has one grain, so each platform has two reach streams, `reach_weekly`
  (`grain: "week"`) and `reach_monthly` (`grain: "month"`), both landing in `wh.ad_reach`.
- **Platforms:** Meta (`reach` with `time_increment=7` from a Monday for weeks and
  `time_increment=monthly` for months, at campaign and account level), TikTok (`reach` for the period's range with no day dimension, campaign and advertiser),
  LinkedIn (`approximateMemberReach`, `timeGranularity=ALL` over the period, by campaign and by
  account), and Google Ads (`metrics.unique_users` with its `impressions`, queried per period with
  no date segment, by campaign). Google reports reach only for the campaign types it measures
  people on (video, Demand Gen, display); a campaign of another type has no reach row, which is no
  data, never 0. Google gives no deduplicated account reach, so Google has no account row, rather
  than a sum of campaigns. Choozle reports none.
- **Weeks** are Monday to Sunday, **months** calendar months, in the account's zone, except
  LinkedIn's, which reports in UTC, so its periods are UTC's. Both are stored, because agencies
  report monthly and a month's reach can't be built from weeks.
- **Restatement:** the weekly stream's window is 14 days and the monthly stream's 62, which the
  SDK starts on a period's first day, so every run re-reads the current and previous week or month.
  The current period is stored as it stands (reach to date) and restated each day until it closes.
  Backfill goes back as far as the campaign stream's, in whole periods. LinkedIn keeps daily
  detail for six months and, with `timeGranularity=ALL`, rounds a range starting before that out
  to whole months; an answer whose `dateRange` isn't the period asked for is left out, so its
  weekly reach goes back about six months and its monthly reach as far as the campaigns do.
- **Reading it.** The catalog's existing `reach` (input, not additive) binds here, and
  `frequency` is new: `reach_impressions` / `reach`, a ratio within one row. As ADR 0002 says, a
  query answers a period measure only where a result row covers exactly one stored row: the query's
  granularity is the stored period (week or month) or its range is exactly one stored period, and
  the row is one connection's campaign or account. Everywhere else (a quarter, two Meta accounts
  summed, Meta and TikTok together, a custom date range) it's null with a new warning,
  `not_by_period`, naming the periods it has. Grouping by `platform` and `campaign_name` works;
  the `ad.` dimensions don't (no platform gives reach per ad by period without a request per ad).
- **Filters and scope.** The account row answers only when nothing narrows the account's
  campaigns: no campaign or custom dimension filter, and an engagement or effort scope (ADR 0011)
  that covers every campaign of the account. Otherwise only campaign rows can answer, and a result
  row answers only if the filter or scope leaves it exactly one campaign; with more it's null with
  `not_by_period`, since campaigns' reach overlaps. Google has no account row, so its reach answers
  only per campaign.
- **Complete periods.** As every metric, reach reports complete periods by default (ADR 0002); a
  query that asks for the current period gets reach to date, marked partial as other metrics are.
- Two platforms' reach are never added: the same person can be reached by both.

### Search impression share

Google's search impression share, and the share lost to budget and to rank, are rates Google
computes over impressions it estimates the ads were eligible for. Rates are never stored
(AGENTS.md), so the warehouse stores the counts behind them, and the share over any range is a
ratio of sums:

`wh.ad_search_share_daily` (per connection and day): `campaign_id`, `ad_group_id` (null on the
campaign's own row), `source_tz`, `impressions` (Google Search network impressions, the share's
numerator), `eligible_impressions` (`impressions` / `search_impression_share`),
`lost_budget_impressions` and `lost_rank_impressions` (`eligible_impressions` × each lost share),
and `capped` (true when any of the three shares came back at a bound Google reports instead of the
value: a search impression share under 10% comes back as 0.0999, and a share lost to budget or
rank over 90% as 0.9001; each bound is read only on the share it belongs to). Unique per connection, day, campaign and
ad group, nulls not distinct; partitioned by month; RLS as every `wh` table.

- **Read** by one more `searchStream` for campaigns and one for ad groups, each with
  `segments.ad_network_type = 'SEARCH'`, so the impressions are the ones Google computes the share
  over, not the search partners' too. Search and Shopping campaigns report it; a row whose share
  Google leaves out (no impressions, or a campaign type without it) isn't stored, so it's no data,
  not 0.
- **Its own facts, not a re-cut.** Its impressions are a subset of the campaign's, so they never
  bind to `impressions`. Campaign rows answer totals, `campaign_name` and custom dimensions; ad
  group rows answer `ad.ad_group`, as a re-cut of the campaign rows.
- **Approximate, and shown so.** Eligible impressions are Google's estimate, and a capped share
  makes them a bound, not a value. The three metrics carry a new catalog flag, `approximate: true`:
  the UI prefixes their values with "≈" and its tooltip says Google estimates eligible
  impressions. When any row behind a result was capped, the query also returns a new warning,
  `approximate_bound`, and the UI adds that Google reported the share as "under 10%", or the share
  lost as "over 90%", on at least one day, as Google Ads itself shows "< 10%". The API, the MCP server and the
  assistant pass the flag and the warning on, so the AI never states the share as exact.

### The `ad.` dimensions

New built-in dimensions, dotted after their family as ADR 0031 and 0032 name theirs:

| Key                 | What it is                               | Read from                                                                 |
| ------------------- | ---------------------------------------- | ------------------------------------------------------------------------- |
| `ad.ad_group`       | Ad group, ad set or asset group, by name | `wh.ad_group_daily` (or a finer re-cut), named by `wh.ad_groups`          |
| `ad.ad`             | Ad or creative, by name                  | `wh.ad_daily`, named by `wh.ads`                                          |
| `ad.ad_type`        | The ad's format                          | `wh.ad_daily`, through `wh.ads`                                           |
| `ad.landing_page`   | The ad's final URL                       | `wh.ad_daily`, through `wh.ads`                                           |
| `ad.device`         | Device category                          | `wh.ad_device_daily`                                                      |
| `ad.keyword`        | Keyword text                             | `wh.ad_keyword_daily`, through `wh.ad_keywords`                           |
| `ad.match_type`     | Keyword or search term match type        | `wh.ad_keyword_daily` through `wh.ad_keywords`; `wh.ad_search_term_daily` |
| `ad.search_term`    | What was searched                        | `wh.ad_search_term_daily`, folded row left out                            |
| `ad.campaign_group` | LinkedIn's campaign group                | `wh.ad_campaign_daily`, through `wh.ad_campaigns`                         |

- **Read through a names table.** Like `campaign_name` today, a dimension named by a dimension
  table groups by the fact's id, then resolves the id to its attribute and merges ids that share a
  value. Two ad sets both named "Prospecting" show as one row, as two campaigns of one name do now.
  A binding declares, per dimension, either a column or an id column and the attribute it resolves
  to.
- **Each binding declares its dimensions** and re-cuts (ADR 0032). The ad inputs (`spend`,
  `impressions`, `clicks`, Google's conversions and the video counts) gain the re-cuts above, listed
  coarsest first: ad group, ad, device, keyword, search term. A query reads the first that has every
  dimension it asks for, never with the totals. So `ad.ad_group` alone reads `wh.ad_group_daily`
  (which has Google's asset groups), and with `ad.ad` reads `wh.ad_daily`; `ad.keyword` with
  `ad.match_type` reads `wh.ad_keyword_daily`; `ad.search_term` with `ad.match_type` reads the
  search term table.
- **Each re-cut names its platforms,** as ADR 0032's bindings may. A connection of a platform the
  chosen re-cut doesn't cover is left out of that input, never folded in under "(not set)", and the
  `not_by_dimension` warning names its platform. So spend by `ad.keyword` for a brand on Google and
  Meta answers Google's keywords and warns that Meta has none; spend by `ad.ad_group` warns for
  LinkedIn, which has no ad groups. Sessions, orders and email never split by an `ad.` dimension.
  `ad.device` and `ad.search_term` together answer null: no table has both.
- **Paired rates pair on the re-cut.** ADR 0023 pairs a rate's parts on one table's rows, and the
  query layer today drops a paired part's re-cuts. Here a paired part reads the same re-cut as its
  partner and pairs on that table's rows, so video view rate, completion rate, cost per video view
  and cost per ThruPlay split by ad group, ad and device. The query layer changes to match.
- **No data versus 0** (ADR 0032): an action input that reads campaign facts counted as 0 to mark
  the days a platform reported gets the same marker on each re-cut, from `wh.ad_daily`,
  `wh.ad_group_daily` and `wh.ad_device_daily`, so a Meta ad with spend and no purchases is 0
  purchases, not missing.
- **Meta's and TikTok's actions** (ADR 0032's `ad_conversions`, `ad_leads`, `link_clicks`,
  `post_engagements`, `appointments`, and attributed `orders` and `revenue`) split by `ad.ad_group`,
  `ad.ad`, `ad.ad_type` and `ad.landing_page` through `wh.ad_detail_action_daily`, and Meta's by
  `ad.device` through `wh.ad_device_action_daily`; TikTok's have no device. Google's chosen
  actions split by `ad.ad_group` through the detail actions, and its own conversions through its
  columns on each re-cut.
- **Reports** offer them as breakdowns labeled for people: Ad group, Ad, Ad format, Landing page,
  Device, Keyword, Match type, Search term, Campaign group.

### New catalog metrics

Every rate is a ratio of sums over the range. Each input reads only its source's rows.

| Key                              | Label                     | Definition                                                                          | Unit, direction |
| -------------------------------- | ------------------------- | ----------------------------------------------------------------------------------- | --------------- |
| `all_conversions`                | All conversions           | sum(`all_conversions`): Google's primary and secondary actions                      | count, up       |
| `all_conversion_value`           | All conversion value      | sum(`all_conversions_value`)                                                        | currency, up    |
| `view_through_conversions`       | View-through conversions  | sum(`view_through_conversions`)                                                     | count, up       |
| `cart_revenue`                   | Cart revenue (Google Ads) | sum(`cart_revenue`)                                                                 | currency, up    |
| `video_views_2s`                 | 2-second video views      | sum(`video_views_2s`)                                                               | count, up       |
| `video_views_6s`                 | 6-second video views      | sum(`video_views_6s`)                                                               | count, up       |
| `thruplays`                      | ThruPlays                 | sum(`video_thruplays`)                                                              | count, up       |
| `video_p25` ... `video_p75`      | Video watched to 25% ...  | sum(`video_p25`) ...                                                                | count, up       |
| `video_completions`              | Video completions         | sum(`video_p100`)                                                                   | count, up       |
| `video_view_rate`                | Video view rate           | `video_views` / `impressions` × 100, paired on `video_views`                        | percent, up     |
| `video_completion_rate`          | Video completion rate     | `video_completions` / `impressions` × 100, paired                                   | percent, up     |
| `cost_per_thruplay`              | Cost per ThruPlay         | `spend` / `thruplays`, paired                                                       | currency, down  |
| `reach_impressions`              | (internal)                | sum(`wh.ad_reach.impressions`), one row                                             | count, neutral  |
| `frequency`                      | Frequency                 | `reach_impressions` / `reach`                                                       | ratio, neutral  |
| `search_share_impressions`       | (internal)                | sum(`wh.ad_search_share_daily.impressions`)                                         | count, neutral  |
| `search_eligible_impressions`    | (internal)                | sum(`eligible_impressions`)                                                         | count, neutral  |
| `search_lost_budget_impressions` | (internal)                | sum(`lost_budget_impressions`)                                                      | count, neutral  |
| `search_lost_rank_impressions`   | (internal)                | sum(`lost_rank_impressions`)                                                        | count, neutral  |
| `search_impression_share`        | Search impression share   | `search_share_impressions` / `search_eligible_impressions` × 100, approximate       | percent, up     |
| `search_lost_is_budget`          | Search lost IS (budget)   | `search_lost_budget_impressions` / `search_eligible_impressions` × 100, approximate | percent, down   |
| `search_lost_is_rank`            | Search lost IS (rank)     | `search_lost_rank_impressions` / `search_eligible_impressions` × 100, approximate   | percent, down   |

- `reach` (already in the catalog, unbound) binds to `wh.ad_reach.reach`.
- `link_clicks` (ADR 0032, Meta's `link_click` action) also reads LinkedIn's `link_clicks`
  column: the same act, a click through to the advertiser's page.
- `all_conversions` is Google's own "All conv." column, which counts secondary actions and so
  counts some conversions twice by design; it is never summed into `ad_conversions`.
- Video counts differ between platforms (a Google TrueView view is 30 seconds or an interaction, a
  Meta video play 3 seconds, a TikTok play a start). Each metric's docs say what each platform
  counts, and a row adding up two platforms carries the existing mixed-sources note.

### Rate limits and cost

Every new request runs through each connector's existing client, which already backs off on the
platform's throttle signals, and adds no concurrency (`rateLimit` stays as it is).

**Stream cadence.** Syncs run every hour. Detail needn't: a report on ad groups or search terms
reads complete days. The connector SDK's stream definition gains an optional `everyHours`: an
incremental run skips the stream when its last full pass (`lastFullAt`, already kept per stream)
was less than that many hours ago, and backfill chunks run as before. Since a stream with
`everyHours` reads its whole window every time it runs, it can't also have `quickWindowDays`, so
every pass is full and `lastFullAt` is exactly its last run, with no new state to keep. The detail
streams here set 6 hours, search terms and reach 24. That is the only SDK change, additive;
absent, a stream stays hourly as every existing one does.

- **Google Ads.** Per account, on top of today's two `searchStream` requests an hour (48 a day):
  every 6 hours, ad group, asset group, ad, device, keyword, ad group conversion actions and the two
  impression share requests (eight, so 32 a day); once a day, search terms, the 30-day window read
  in 7-day requests, each twice (`search_term_view`, and `campaign_search_term_view` for Performance
  Max: ten), and reach, one request per period in the windows (the current and
  previous week and month: four). The new campaign columns ride the existing campaign query. So an
  account goes from 48 requests a day to about 94. A `searchStream` is one operation however many
  rows it returns. Google sunset developer tokens on September 9, 2026: access levels now belong to
  the Google Cloud project whose OAuth client makes the calls ([Access levels and permissible
  use](https://developers.google.com/google-ads/api/docs/api-policy/access-levels)). Basic access
  allows 15,000 operations a day on production accounts, about 159 accounts at this rate across
  every workspace the project serves; Explorer allows 2,880, about 30. A self-hosted install uses
  its own Cloud project; the connector docs tell one with more accounts than that to apply for
  Standard access, which has no daily cap. Standard access still takes an application: Google's
  Compliance team audits it by hand, started from the Google Ads API Overview page of a project
  already at Basic. Backcast Cloud serves every tenant from one Cloud project, so Cloud needs
  Standard access, and so needs that application to be made and approved: the maintainer is
  applying for it on hosted Backcast's Cloud project (2026-12-12). The search term
  backfill stops at 13 months. Google's per-customer throttle is already a rate-limit error the
  runner retries later.
- **Meta.** Per account, on top of today's two Insights requests an hour (48 a day): every 6 hours,
  ad set, ad, ad actions, device and device actions (five Insights requests, 20 a day; each stream
  reads on its own), and creatives from the `ads` edge for the ads that delivered in the window,
  50 ids a request (one or two for most accounts, about 8 a day); once a day, reach (week and month,
  each at campaign and account level: four). So an account goes from 48 Insights calls a day to
  72, and makes about 8 `ads` edge calls, which count against the `ads_management` business use
  case, not `ads_insights`. Meta's `ads_insights` budget allows each ad account a number of calls an
  hour that grows with its active ads and is in the hundreds an hour even for a small account, so
  three an hour stays a small fraction of it. Heavier calls cost more of it than light ones, which
  is what the guard is for: every response's usage headers (app, ad account, business use case,
  Insights throttle) are recorded, and the `UsageGuard` waits the time Meta names when any runs
  hot, before Meta blocks anything. Big ad-level and device reports go through `readInsights`,
  which halves the page size and falls back to an async report job. Each detail pass reads the
  whole 28-day restatement window (no quick window, as `everyHours` requires), four times a day
  rather than the campaign streams' hourly quick passes.
- **TikTok.** Every 6 hours, ad group, ad and ad actions reports, and `ad/get` for the ads that
  delivered, 100 a page; once a day, reach (four). TikTok's per-app limits are by the minute; its
  40100 answer is already a rate-limit error that the runner retries later.
- **LinkedIn.** Every 6 hours, `adAnalytics` with `pivots=List(CAMPAIGN,CREATIVE)` for delivery and again for
  conversions (each under the 20-field limit), the creatives finder and the campaign groups, and a
  metadata read for each creative in the window still without a landing page, at most 300 a run,
  busiest first: one request per creative, repeated each run, since the connector doesn't see what
  the warehouse already holds. The warehouse keeps a known landing page when a run reads none, and
  a 429 ends that run's metadata reads without failing the stream. Once
  a day, reach (four). `adAnalytics` answers at most 15,000 elements with no paging, and a
  creative-by-day answer over the 90-day window could pass that, so the creative streams read in
  chunks of days sized to stay under it, and halve a chunk whose answer comes back full rather than
  trust it. LinkedIn's daily per-app quotas are shown in its developer portal; a 429 is already a
  rate-limit error.
- **Choozle.** No new request: the ad group rows are already in the report it reads.

### Backfill

The new streams backfill to the depth of their platform's campaign stream, newest first in 30-day
chunks (the SDK's default), except search terms (13 months). A connection's history fills in over
its next syncs; no manual step. The new campaign columns fill for the restatement window on the
next sync and back to the full history on the next backfill; LinkedIn's link clicks and TikTok's
2-second, 6-second and 100% counts fill from raw in the migration.

### Privacy

- Search terms are what people typed, and can hold a name, an address or a phone number. Google
  already withholds rare terms. Backcast stores them as Search Console queries are stored: text in
  the brand's workspace under RLS, covered by retention (ADR 0025), never sent anywhere but the
  brand's own reports, and to the AI as data, never instructions (AGENTS.md).
- Final URLs lose their query string and fragment before they are stored.
- Nothing here identifies a person: every row is an ad object or an aggregate.

### Demo data

The demo generator gives its Google, Meta and TikTok campaigns ad groups and ads with types and
landing pages, device splits, Google keywords and search terms with match types, video counts and
weekly and monthly reach, so every new breakdown and metric shows in the demo.

### Delivery

Stacked PRs, each with its tests: the SDK's `everyHours`; migration 0065 (the dimension tables,
re-cuts, search impression share and campaign columns, with the LinkedIn and TikTok fills from
raw) and the mappings; then each connector (Google, Meta,
TikTok, LinkedIn, Choozle) with recorded-fixture contract tests; migration 0068 (`wh.ad_reach`)
and the reach streams; then the semantic layer (dimensions through names tables, re-cut bindings,
period measures) with tenant isolation tests for every new query path; then the catalog metrics,
the report builder's breakdown labels, demo data and docs.

## Consequences

- Reports can show spend, results and creative performance by ad group, ad, ad format, landing
  page, device, keyword, match type and search term, and reach and frequency by week and month.
- The warehouse grows by twelve tables. The search term table is the biggest: at most about 400
  rows per ad group and day, plus one folded row.
- Syncs make more requests, mostly every 6 hours: about 46 more a day per Google account, about
  32 per Meta account, fewer for TikTok, none for Choozle. LinkedIn adds a few analytics requests
  plus one creative metadata read per sponsored creative active in the 90-day window, up to 300 a
  run (1,200 a day) for the busiest accounts, against quotas LinkedIn shows only in its developer
  portal; a rate limit there costs landing pages for that run, never the data. A self-hosted install on
  Google Basic access tops out around 159 Google accounts per Cloud project (about 30 on
  Explorer); Cloud needs Standard access, which takes an application Google audits by hand, applied
  for on hosted Backcast's Cloud project.
- Search impression share is the first approximate metric, labeled so everywhere it shows.
- Dimensions read through names tables generalize how `campaign_name` already works, so the query
  layer has one way to name things.
- Period measures enter the semantic layer; ADR 0002 has always required them to answer only for a
  whole stored period, and now they do.
- Changing the warehouse schemas, the query API's dimensions and the metric catalog is a shared
  contract change, made here and nowhere else.

## Open questions

The four questions raised while drafting are answered in the decision above, and the maintainer
accepted each answer with this ADR:

1. **Google reach:** included, in `wh.ad_reach`, for the campaign types Google reports it on, with
   no account row.
2. **Search impression share and the share lost to budget and rank:** included, as eligible
   impressions in `wh.ad_search_share_daily`, so the share is a ratio of sums; capped rows are
   flagged and the share is shown as approximate.
3. **Meta conversions by device:** included, in `wh.ad_device_action_daily`, from the device
   request itself, so no extra call.
4. **Conversion actions by Google ad group:** included, in `wh.ad_detail_action_daily`, as the last
   PR of this stack.
