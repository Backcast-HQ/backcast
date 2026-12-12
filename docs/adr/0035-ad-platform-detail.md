# 0035. Ad platform detail below the campaign

- Status: Proposed
- Amends: [0002](0002-warehouse.md) (ad re-cuts below the campaign, more columns on the campaign
  facts, and the first period table for reach), [0009](0009-semantic-layer-and-query-api.md) (`ad.`
  dimensions, dimensions read through a names table, and period measures),
  [0023](0023-paid-ad-engagement.md) (Google and Meta fill the engagement and video counts) and
  [0032](0032-breakdowns-and-landed-metrics.md) (LinkedIn's landing page clicks count as link
  clicks). Adds to the metric catalog ([0004](0004-core-data-model.md)).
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
- **LinkedIn** (`adAnalytics`): `pivot=CREATIVE`; `approximateMemberReach` with
  `timeGranularity=ALL` over a range; `videoFirstQuartileCompletions`, `videoMidpointCompletions`,
  `videoThirdQuartileCompletions` and `videoCompletions`; `landingPageClicks`. Creatives' names
  and types come from the creatives finder, campaign groups from `adCampaignGroups`. At most 20
  fields a request.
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
- **`ad_type`** is the platform's own word: Google's `ad.type` (`RESPONSIVE_SEARCH_AD`), TikTok's
  `ad_format` (`SINGLE_VIDEO`), LinkedIn's creative content type (`SINGLE_IMAGE`, `VIDEO`,
  `CAROUSEL`, `TEXT_AD`). Meta's creative has no single type, so its format is derived from the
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
`campaign_name` split them too.

| Table                       | Grain (per day)                             | Measures                       | Platforms                                           |
| --------------------------- | ------------------------------------------- | ------------------------------ | --------------------------------------------------- |
| `wh.ad_group_daily`         | campaign, ad group                          | core, video                    | Google (ad and asset groups), Meta, TikTok, Choozle |
| `wh.ad_daily`               | campaign, ad group, ad                      | core, video                    | Google, Meta, TikTok, LinkedIn                      |
| `wh.ad_device_daily`        | campaign, device                            | core                           | Google, Meta                                        |
| `wh.ad_keyword_daily`       | campaign, ad group, keyword                 | core                           | Google                                              |
| `wh.ad_search_term_daily`   | campaign, ad group, search term, match type | core, `folded`                 | Google                                              |
| `wh.ad_detail_action_daily` | campaign, ad group, ad, action              | conversions, conversions value | Meta, TikTok                                        |

- **Core measures:** `impressions`, `clicks`, `spend`, and where the platform has them on that
  level, `conversions`, `conversions_value`, `all_conversions`, `all_conversions_value` (Google's
  primary and all actions) and `video_views`. **Video:** the watch-depth columns below. A column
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
  `PERFORMANCE_MAX`). The report is large, so each ad group's day keeps its top 200 terms by
  spend and its top 200 by impressions, and folds the rest into one `(other)` row (`folded`), as
  Search Console's queries do (ADR 0032). Google itself omits rare terms. So, as in Google Ads'
  own report, a range's search terms add up to less than its totals; the docs say so.
- **Ad-level actions** hold Meta's and TikTok's conversion actions per ad, classified exactly as
  the campaign actions are (ADR 0016, 0032). Google's ad groups and ads carry their own primary and
  all conversions, so Google needs no action re-cut here; conversion actions by ad group stay a
  later step.
- **Landing page** has no table of its own. It is the ad's `final_url`, read off `wh.ads` for the
  ad re-cut's rows, so every platform with ads answers it the same way and it costs no request.
  Signal reads Google's `landing_page_view` instead; the two differ only where a keyword sets its
  own final URL, which is rare, and ours also covers Meta, TikTok and LinkedIn without a second
  report. An ad's URL is its current one: editing it moves the ad's history, as a rename does.
- **Performance Max** has asset groups and no ads, and Google won't segment it by keyword or search
  term (its search term insights are categories, not terms). So the ad, keyword and search term
  re-cuts hold less spend than the totals for an account that runs it, as do smart and hotel
  campaigns. That is what Google's own reports show, and the docs say so.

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

- `video_views`: Google's `video_trueview_views`; Meta's `video_view` action (3-second plays, what
  Ads Manager calls video plays).
- `engagements`: Google's `engagements`. Meta's stays null: its `post_engagement` is a different
  act and is ADR 0032's `post_engagements`.

Notes:

- Google reports video quartiles as shares of impressions, not counts. The warehouse stores the
  share times the row's impressions, as Search Console's position is stored weighted (ADR 0032),
  so a quartile over any range divides back to exactly what Google shows. The columns are numeric
  for that reason; every other platform's are whole counts.
- Google's `metrics.revenue_micros` is cart data revenue, from conversions with cart data. It
  never adds into `revenue` (Shopify is the ground truth for sales) or `ad_conversion_value`.
- LinkedIn's `landingPageClicks` has been landed in raw all along. The migration fills history from
  raw, as ADR 0023's did, with no call to LinkedIn.

### Reach and frequency at the platform's period

Reach counts people, so a week's isn't the sum of its days nor a month's the sum of its weeks (ADR
0002). It lands in a period table, the first in the warehouse:

`wh.ad_reach` (per connection): `period` (`week` or `month`), `period_start` (a Monday, or the
1st), `campaign_id` (null for the whole account), `source_tz`, `reach`, `impressions` (the same
period's, so frequency pairs on one row), `run_id`. One row per connection, period, start and
campaign, nulls not distinct. Not partitioned: a few rows per campaign a month.

- **Platforms:** Meta (`reach` with `time_increment` the period's days, at campaign and account
  level), TikTok (`reach` for the period's range with no day dimension, campaign and advertiser),
  LinkedIn (`approximateMemberReach`, `timeGranularity=ALL` over the period, by campaign and by
  account). Google Ads reports reach (`unique_users`) only for some campaign types and not by day;
  it is left out until a brand asks (open question 1). Choozle reports none.
- **Weeks** are Monday to Sunday in the account's zone, **months** calendar months. Both are
  stored, because agencies report monthly and a month's reach can't be built from weeks.
- **Restatement:** every sync re-reads the current and previous week and month, so a period still
  filling is restated until it closes. Backfill goes back as far as the campaign stream's.
- **Reading it.** The catalog's existing `reach` (input, not additive) binds here, and
  `frequency` is new: `reach_impressions` / `reach`, a ratio within one row. As ADR 0002 says, a
  query answers a period measure only where a result row covers exactly one stored row: the query's
  granularity is the stored period (week or month) or its range is exactly one stored period, and
  the row is one connection's campaign or account. Everywhere else (a quarter, two Meta accounts
  summed, Meta and TikTok together, a custom date range) it's null with a new warning,
  `not_by_period`, naming the periods it has. Grouping by `platform` and `campaign_name` works;
  the `ad.` dimensions don't (no platform gives reach per ad by period without a request per ad).
- Two platforms' reach are never added: the same person can be reached by both.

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
  `impressions`, `clicks`, Google's conversions and the video counts) gain the re-cuts above; a
  query reads the first re-cut that has every dimension it asks for, never with the totals.
  `ad.ad_group` with `ad.ad` reads `wh.ad_daily`; `ad.keyword` with `ad.match_type` reads
  `wh.ad_keyword_daily`; `ad.search_term` with `ad.match_type` reads the search term table.
- **A metric its source can't split has no data.** Spend by `ad.keyword` answers only Google's
  rows; a brand's Meta spend is null with `not_by_dimension`, as ADR 0032 does for spend by
  channel. Sessions, orders and email never split by an `ad.` dimension. `ad.device` and
  `ad.search_term` together answer null: no table has both.
- **Meta's and TikTok's actions** (ADR 0032's `ad_conversions`, `ad_leads`, `link_clicks`,
  `post_engagements`, `appointments`, and attributed `orders` and `revenue`) split by `ad.ad_group`,
  `ad.ad`, `ad.ad_type` and `ad.landing_page` through `wh.ad_detail_action_daily`, and not by
  device. Google's split through its own columns on each re-cut.
- **Reports** offer them as breakdowns labeled for people: Ad group, Ad, Ad format, Landing page,
  Device, Keyword, Match type, Search term, Campaign group.

### New catalog metrics

Every rate is a ratio of sums over the range. Each input reads only its source's rows.

| Key                         | Label                     | Definition                                                     | Unit, direction |
| --------------------------- | ------------------------- | -------------------------------------------------------------- | --------------- |
| `all_conversions`           | All conversions           | sum(`all_conversions`): Google's primary and secondary actions | count, up       |
| `all_conversion_value`      | All conversion value      | sum(`all_conversions_value`)                                   | currency, up    |
| `view_through_conversions`  | View-through conversions  | sum(`view_through_conversions`)                                | count, up       |
| `cart_revenue`              | Cart revenue (Google Ads) | sum(`cart_revenue`)                                            | currency, up    |
| `video_views_2s`            | 2-second video views      | sum(`video_views_2s`)                                          | count, up       |
| `video_views_6s`            | 6-second video views      | sum(`video_views_6s`)                                          | count, up       |
| `thruplays`                 | ThruPlays                 | sum(`video_thruplays`)                                         | count, up       |
| `video_p25` ... `video_p75` | Video watched to 25% ...  | sum(`video_p25`) ...                                           | count, up       |
| `video_completions`         | Video completions         | sum(`video_p100`)                                              | count, up       |
| `video_view_rate`           | Video view rate           | `video_views` / `impressions` × 100, paired on `video_views`   | percent, up     |
| `video_completion_rate`     | Video completion rate     | `video_completions` / `impressions` × 100, paired              | percent, up     |
| `cost_per_thruplay`         | Cost per ThruPlay         | `spend` / `thruplays`, paired                                  | currency, down  |
| `reach_impressions`         | (internal)                | sum(`wh.ad_reach.impressions`), one row                        | count, neutral  |
| `frequency`                 | Frequency                 | `reach_impressions` / `reach`                                  | ratio, neutral  |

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
platform's throttle signals, and adds no concurrency (`rateLimit` stays as it is):

- **Google Ads.** Seven more `searchStream` requests per account and sync window (ad group, asset
  group, ad, device, keyword, search term, and campaign columns ride the existing campaign query).
  A `searchStream` is one operation however many rows it returns, against Basic access's 15,000 a
  day per developer token; at the current schedule that is a few hundred accounts before a token
  with Basic access runs short, and Standard access has no daily cap. The search term stream is the
  heavy one: it reads its window in 7-day requests so no single answer is huge, re-reads 3 days on
  most runs and the full 30 once a day (`quickWindowDays`), and its backfill stops at 13 months.
- **Meta.** Five more Insights requests per account and window (ad set, ad with its actions and
  video counts, device, weekly reach, monthly reach), each through `readInsights`, which halves the
  page size and falls back to an async report for big accounts, and the `UsageGuard`, which waits
  when any of Meta's usage headers (app, ad account, business use case, Insights throttle) runs
  hot. Creatives are read from the `ads` edge only for ads that delivered in the window, 50 ids a
  request. The ad-level request is the costly one under the `ads_insights` business use case, so
  it uses the 3-day quick window like the campaign streams.
- **TikTok.** Two more report requests per window (ad group, ad), two for reach, and `ad/get`
  for the ads that delivered, 100 a page. TikTok's per-app limits are by the minute; its 40100
  answer is already a rate-limit error that the runner retries later.
- **LinkedIn.** One more `adAnalytics` request per window (`pivot=CREATIVE`), two for reach, the
  creatives finder and the campaign groups. Each stays under the 20-field limit. LinkedIn's daily
  per-app quotas are shown in its developer portal; a 429 is already a rate-limit error.
- **Choozle.** No new request: the ad group rows are already in the report it reads.

### Backfill

The new streams backfill to the depth of their platform's campaign stream, newest first in 30-day
chunks (the SDK's default), except search terms (13 months). A connection's history fills in over
its next syncs; no manual step. The new campaign columns fill for the restatement window on the
next sync and back to the full history on the next backfill; LinkedIn's link clicks fill from raw
in the migration.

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

Stacked PRs, each with its tests: migration 0065 (the dimension tables, re-cuts and campaign
columns, with the LinkedIn backfill from raw) and the mappings; then each connector (Google, Meta,
TikTok, LinkedIn, Choozle) with recorded-fixture contract tests; migration 0068 (`wh.ad_reach`)
and the reach streams; then the semantic layer (dimensions through names tables, re-cut bindings,
period measures) with tenant isolation tests for every new query path; then the catalog metrics,
the report builder's breakdown labels, demo data and docs.

## Consequences

- Reports can show spend, results and creative performance by ad group, ad, ad format, landing
  page, device, keyword, match type and search term, and reach and frequency by week and month.
- The warehouse grows by nine tables. The search term table is the biggest: at most about 400
  rows per ad group and day, plus one folded row.
- Syncs make more requests: seven for Google, five or six for Meta, about five for TikTok and
  LinkedIn, none for Choozle. Big Meta accounts spend more of their Insights budget on the ad-level
  request.
- Dimensions read through names tables generalize how `campaign_name` already works, so the query
  layer has one way to name things.
- Period measures enter the semantic layer; ADR 0002 has always required them to answer only for a
  whole stored period, and now they do.
- Changing the warehouse schemas, the query API's dimensions and the metric catalog is a shared
  contract change, made here and nowhere else.

## Open questions

Each has a recommendation, which this ADR follows unless the maintainer overrides it at
acceptance.

1. **Google reach.** Google's `unique_users` covers video, Demand Gen and display campaigns, by
   range only. **Recommendation: leave it out for now.** It covers only some campaign types, so an
   account's reach would be partial without saying so. Add it when a brand that runs video on
   Google asks, as more rows in `wh.ad_reach`.
2. **Google search impression share** (`search_impression_share`, lost to budget and to rank) is a
   rate. Storing eligible impressions (impressions ÷ share) would let it be a ratio of sums, but
   Google rounds the share and caps it ("< 10%"), so the sum would be approximate.
   **Recommendation: leave it out of this ADR.** Every other number here is exact; impression
   share needs its own decision on how an approximate measure is labeled.
3. **Meta conversions by device.** Meta allows actions with the device breakdown.
   **Recommendation: leave them out for now.** It would need a device column on the ad-level action
   re-cut and a heavier Insights request on every sync. Device stays delivery (spend, impressions,
   clicks, video) for Meta and adds Google's own conversions.
4. **Conversion actions by Google ad group**, which Signal has. **Recommendation: build it, as the
   last PR of this stack.** Google's rows land in `wh.ad_detail_action_daily` at ad group level
   (null `ad_id`, the key unique with nulls not distinct), from one more `searchStream` per sync.
   A brand's chosen purchase actions (ADR 0016) and lead actions then split by ad group on Google
   too, as they do on Meta and TikTok.
