# 0022. Warehouse facts for organic, local, merchant, CRM and SEO sources

- Status: Accepted
- Amends: [0002](0002-warehouse.md) (new `wh` tables, a new `cumulative` aggregation, `last`
  per subject, shorter restatement windows declared with evidence, and the zero-row safety check
  exempting a window that held no rows before),
  [0009](0009-semantic-layer-and-query-api.md) (new catalog metrics; an opt-in paired-rows rate counts only rows that report both its
  parts),
  [0011](0011-engagements-and-efforts.md) (HubSpot marketing emails become efforts)
- Date: 2026-12-09

## Context

Signal, the in-house tool Backcast replaces, reads six sources Backcast has no facts for: Google
Business Profile, YouTube, LinkedIn company pages, Google Merchant Center, HubSpot and Semrush. None fits the existing
tables. `wh.ad_campaign_daily` is paid media with spend; `wh.web_sessions_daily` and the Search
Console tables are one platform's shape each; `wh.email_*` is Klaviyo's. The build plan's "Beyond
paid" section puts every connector run on your own credentials in the open source core, with local,
organic social, SEO rank tracking and CRM as first-class channels.

What Signal learned, and this ADR keeps:

- **Two grains of one source disagree, and the coarser one is right.** YouTube's per-video report
  drops views it won't attribute to a video; summing it understates the channel. Merchant Center's
  per-product cut may withhold products. Totals come from the uncapped stream (ADR 0002).
- **Store sums, never averages.** Signal stores star rating as a rating sum and a count, YouTube
  watch time rather than average view duration, and rank as a position sum and a ranked-keyword
  count. It refuses ratio measures at configuration time.
- **Some figures have no history.** Business Profile review totals exist only as they stand now.
  Semrush domain and backlink figures are monthly. Keyword counts are levels: "keywords in the top
  10" summed over a month is keyword-days, not keywords.
- **Access is the slow part.** A Google Cloud project gets zero Business Profile quota until Google
  approves an access request. The Merchant API needs the project registered with a merchant account
  before any call works. Semrush bills per line, and daily Position Tracking used up a unit package
  within days, so Signal reads it weekly.
- **Names keep channels apart.** A free-listing click is neither a paid click nor an organic search
  click; Signal prefixes its measures so they can't be summed into `clicks`.

The SDK already supports every grain needed (`day`, `week`, `month`, `snapshot`, `record`), and
the catalog already has `last` aggregation and unbound `followers_gained`, `keywords_top_3` and
`keywords_top_10`. What's missing is tables, bindings and a few metrics.

## Decision

Tables are named for the subject, not the provider, so the next provider of the same kind (Ahrefs,
DataForSEO, Meta organic, TikTok organic, Salesforce) lands in the same table under its own ADR
instead of a parallel one. Every table follows ADR 0002: `workspace_id` and `connection_id`, RLS
and grants on the parent only, month partitions on the date column, `numeric(20, 6)` money with
`currency`, `run_id`, and a `source_tz` (or, for record grain, `report_tz`). A platform figure a
provider doesn't report is `null`, never 0: no data, not zero.

Restatement windows below ADR 0002's 60-day default are declared per stream with their evidence,
as GA4 (7 days) and Search Console (5) already are; the evidence here is Signal's measured
windows. Where there is none, the default stands. ADR 0002's zero-row safety check holds a run
only when the window held rows before, so a quiet stream (a portal that sent no email in the
window) isn't held for review on every run.

Every source below is **core** (AGPL, own credentials). Nothing here is PRO. The PRO features
that read these facts, as the build plan has it, are alerts on ceiling metrics (a ranking drop, a
rating below target), AI channel summaries and portfolio rollups. **Cloud** offers managed Google
apps with Business Profile access approved, the Merchant API registered and OAuth verification
done, and a LinkedIn app with Community Management access (kept apart from any LinkedIn Ads
app, see below), so its users skip those steps. Semrush and HubSpot stay bring-your-own-key in every edition;
Backcast doesn't resell rank data.

### Google Business Profile (local)

**What it gives.** The Performance API returns daily values per location: call clicks, website
clicks, direction requests, bookings, conversations, and impressions split four ways (desktop or
mobile, Search or Maps). The legacy v4 reviews list returns every review with its `createTime`,
`updateTime` and star rating, plus the location's current total and average. There's no history
of totals, but every review is dated, so history can be rebuilt from the list.

**Tables.**

- `wh.local_locations` (dimension): `location_id`, `account_id` (v4 reviews need
  `accounts/<a>/locations/<l>`), `title`, `locality` (storefront city; offices of one business
  often share a title), `updated_at`.
- `wh.local_location_daily` (day, totals): key (`connection_id`, `date`, `location_id`).
  `call_clicks`, `website_clicks`, `direction_requests`, `bookings`, `conversations`,
  `impressions_search_desktop`, `impressions_search_mobile`, `impressions_maps_desktop`,
  `impressions_maps_mobile`, all `bigint`. A location-day the API reports is stored even when every value is 0: the
  platform said zero, which is data, and a quiet week must read as 0, not as no data. The rows
  are small. Restatement 7 days (Signal's window). `source_tz`
  is provisionally `utc`, because Google doesn't document the Performance API's day; the
  connector PR verifies it against the Profile's own insights before shipping and fixes it if
  that's wrong.
- `wh.local_reviews` (record): one row per review. `review_id`, `location_id`, `created_at`,
  `updated_at`, `report_date` (`created_at` in the brand's reporting zone, as Shopify orders are),
  `report_tz`, `star_rating smallint` (1 to 5, null when unrated), `has_reply boolean`. No reviewer
  name, photo or text. Each sync re-lists a location's reviews in full (hundreds per location, a
  few pages) and replaces its rows, so a review Google removes leaves history. After each sync the
  loader compares the row count with Google's `totalReviewCount` and reports a mismatch as a sync
  warning.

**Catalog.**

| Metric                     | Kind                                                               | Direction |
| -------------------------- | ------------------------------------------------------------------ | --------- |
| `local_impressions`        | sum of the four impression columns                                 | up        |
| `local_search_impressions` | sum of the two Search columns                                      | up        |
| `local_maps_impressions`   | sum of the two Maps columns                                        | up        |
| `local_calls`              | sum                                                                | up        |
| `local_website_clicks`     | sum                                                                | up        |
| `local_direction_requests` | sum                                                                | up        |
| `local_bookings`           | sum                                                                | up        |
| `new_reviews`              | sum: reviews with `report_date` in the period                      | up        |
| `new_review_rating_sum`    | sum: their star ratings                                            | up        |
| `new_review_rating`        | ratio `new_review_rating_sum / new_rated_reviews`                  | up        |
| `reviews_total`            | **cumulative**: reviews created on or before the period's last day | up        |
| `review_rating`            | ratio of cumulatives `rating_sum_total / rated_reviews_total`      | up        |

`new_rated_reviews`, `rating_sum_total` and `rated_reviews_total` are inputs, so the ratios divide
by rated reviews only; an unrated review counts toward the totals and adds nothing to the rating.
`cumulative` is a new aggregation (see "Catalog changes" below).

**Efforts.** None. A location is an always-on asset, not a campaign. It's a dimension for filtering
and for a multi-location brand, whose locations sum (ADR 0002: selection keys on the account).

**Access for a self-hoster.** A Google Cloud project with the Business Profile APIs enabled, an
OAuth client with the `business.manage` scope, and Google's approval of the Business Profile API
access request. Until approval the project's quota is 0 requests a minute, which the connector
reports as "access not approved", not as a rate limit. Approval takes days to weeks and needs a
business that manages profiles, so the setup checklist says to file it first.

### Organic social: YouTube and LinkedIn Pages

Organic social is one subject with one set of tables and metrics, so Facebook Pages, Instagram and
TikTok follow by mapping into them, not by adding parallel ones. YouTube and LinkedIn company pages
are its first two providers. Paid-ad engagement (video views, likes and the like on ad facts) is
ADR 0023's, on the ad tables. To keep the two apart, every organic metric here is prefixed
`social_`, except the follower metrics, which only organic social has. This ADR doesn't bind the
catalog's existing `engagements`, `reach` or `engagement_rate`; ADR 0023 decides what they mean.

**What YouTube gives.** The YouTube Analytics Query API returns any window on demand, by day, for
a channel: views, estimated minutes watched, subscribers gained and lost, likes, comments, shares.
Its top-videos report takes no `day` dimension and returns at most 200 videos, so it's asked one
day at a time. Averages and rates (average view duration, CTR) are also offered and aren't stored.
Thumbnail impressions exist only in the bulk Reporting API, which covers the 30 days before a job
is created, so they're out. The Data API gives the channel's current subscriber count and each
video's title, publish time and duration.

**What LinkedIn gives.** For a company page (an organization), the Community Management API
returns daily page totals over a time range: impressions, clicks, likes (reactions), comments and
shares across the page's posts (`organizationalEntityShareStatistics`), and organic and paid
follower gains (`organizationalEntityFollowerStatistics`). It also returns unique impressions and
an engagement rate, which aren't stored: one is a distinct count and the other a ratio. Days are
UTC. Statistics reach back only 12 months, rolling, and a request starting earlier is refused.
The follower total comes from `networkSizes`, as it stands now. Per-post statistics are lifetime
counters with no daily breakdown, so they're out of this ADR (open question 8).

**Tables.** Columns a provider doesn't report are null, never 0.

- `wh.social_accounts` (dimension): `account_id` (YouTube's `UC…` channel id, LinkedIn's
  organization id), `name`, `handle`.
- `wh.social_posts` (dimension): `post_id`, `account_id`, `title`, `published_at`, `format`
  (`video`, `short`, `live` for YouTube; later providers add `image`, `reel`, `carousel` and so on),
  `duration_seconds`. Titles and captions are data, never instructions.
- `wh.social_account_daily` (day, totals): key (`connection_id`, `date`, `account_id`).
  - Reach of content: `impressions` (LinkedIn; null for YouTube, whose Query API has none),
    `video_views` and `watch_minutes numeric` (YouTube; null for LinkedIn).
  - Engagement: `clicks` (LinkedIn post clicks), `likes`, `comments`, `shares`. Instagram's
    `saves` is added by its own ADR.
  - Followers: `followers_gained` (organic, gross), `followers_gained_paid` (LinkedIn's paid
    follower gain; null where the platform doesn't split it), `followers_lost` (YouTube; null for
    LinkedIn, which reports gains only), and `followers_net_change` (a platform's net change when
    it reports only that; may be negative; null otherwise). Gained and lost are both stored,
    because netting them at load throws away the difference between churn and growth. The
    LinkedIn connector PR checks its organic gain against `networkSizes` from one day to the next:
    if the gain is gross it lands in `followers_gained`; if it nets unfollows in, it lands in
    `followers_net_change` instead, and LinkedIn's `followers_gained` is null.
  - `source_tz`: `America/Los_Angeles` for YouTube (YouTube Analytics reports Pacific days;
    verify in the connector PR), `UTC` for LinkedIn. Days the platform reports are stored even
    when every value is 0. LinkedIn's share and follower statistics come from two endpoints, both
    asked for every day of the window, and each leaves out its own quiet days, so on a day one
    endpoint reports and the other doesn't, the other's columns are 0, not null.
  - YouTube: reporting lag 2 days, restatement 60 days (the default; one request per window),
    backfill 12 months. LinkedIn: restatement 60 days, backfill 364 days (its limit). History
    older than that is Backcast's own from the day of connection, and a backfill chunk before the
    limit isn't requested, so stored days aren't deleted.
- `wh.social_post_daily` (day, capped re-cut of `social_account_daily`): key adds `post_id` and
  `folded`. For YouTube, the top 200 videos a day by views, and one `(other)` row, flagged
  `folded`, holding the channel total less the listed videos, computed by the connector from the
  same day's channel row. Never used for totals. Restatement 7 days, since it costs a request per
  day. Each 60-day totals run recomputes `(other)` for days 8 to 60 from the stored listed rows,
  with no API call, so the breakdown still adds up to the restated total. YouTube removes invalid
  views after the fact, so `(other)` may be negative, as ad conversions may, and its measure
  columns carry no `>= 0` check. LinkedIn writes no rows here yet.
- `wh.social_account_snapshot` (snapshot): `date`, `account_id`, `followers`, `posts`. Dated the
  day read, not backfilled. The YouTube Data API rounds subscriber counts to three significant
  figures, so YouTube's `followers` is labeled approximate; the connector PR checks whether the
  owner's grant reads an exact figure and drops the label if it does. LinkedIn's `networkSizes` is
  exact.

**Catalog.**

| Metric                         | Kind                                                                                         | Direction |
| ------------------------------ | -------------------------------------------------------------------------------------------- | --------- |
| `social_impressions`           | sum                                                                                          | up        |
| `social_video_views`           | sum                                                                                          | up        |
| `social_watch_minutes`         | sum                                                                                          | up        |
| `social_average_view_duration` | paired-rows ratio `social_watch_minutes / social_video_views`, ×60 to seconds                | up        |
| `social_clicks`                | sum                                                                                          | up        |
| `social_likes`                 | sum                                                                                          | up        |
| `social_comments`              | sum                                                                                          | up        |
| `social_shares`                | sum                                                                                          | up        |
| `social_engagements`           | sum of `likes + comments + shares`, each summed first                                        | up        |
| `social_engagement_rate`       | paired-rows ratio `social_engagements / social_impressions`                                  | up        |
| `followers_gained`             | existing input: `coalesce(followers_gained, 0) + coalesce(followers_gained_paid, 0)` per row | up        |
| `followers_gained_paid`        | sum                                                                                          | neutral   |
| `followers_lost`               | sum                                                                                          | down      |
| `net_followers`                | sum of a per-row net (below)                                                                 | up        |
| `followers`                    | last (snapshot)                                                                              | up        |

`social_engagements` is the same on every platform: reactions, comments and shares (and saves,
once a platform with saves joins). Clicks are their own metric, so `social_engagement_rate` won't
match LinkedIn's own figure, which adds clicks and follows; the definition that holds across
platforms wins. Its denominator is impressions, which add up by day, rather than reach, which
doesn't.

The two social rates are paired-rows rates (see "Catalog changes"): they count only rows that
report both parts, so YouTube's engagements, which have no impressions beside them, never inflate
LinkedIn's rate. `followers_gained` reads a row only where its organic or paid column isn't
null, so it always means gross gains, including LinkedIn's paid gains if its organic gain turns
out to be net.

`net_followers` is a plain sum over rows of each row's net change, computed per row as stored
measures are combined at query time:

- on a row that reports losses: `followers_gained + coalesce(followers_gained_paid, 0) −
followers_lost`;
- on a row that reports `followers_net_change`: `followers_net_change +
coalesce(followers_gained_paid, 0)`, so paid gains count toward the net on every platform;
- on any other row: no value, so a platform that reports only gross gains (and no net) adds
  nothing to `net_followers` rather than overstating it.

Summing per-row nets is the same as netting summed parts, so it needs no new aggregation, and the
churn stays visible in `followers_gained` and `followers_lost`.

**Efforts.** Videos and posts aren't discovered as efforts. An active channel posts several a
week, and Shorts make it dozens, which would bury the unassigned list ADR 0011 already worries
about. A person can link a post to an effort by hand once `effort_links.object_type` gains
`social_post`, an additive value that ships with the first UI for it.

**Access for a self-hoster.**

- YouTube: a Google OAuth client with `youtube.readonly` and `yt-analytics.readonly`. Both are
  sensitive scopes: an unverified app works for up to 100 users behind Google's warning screen,
  which suits most self-hosters, and Google's verification removes the limit. The app must be
  published ("In production"), because Google expires refresh tokens from apps in "Testing" after
  7 days. A grant covers one channel (a Brand Account), so a brand with two channels makes two
  grants. The connector addresses `channel==<id>`, never `MINE`, so a grant can't silently report
  another channel.
- LinkedIn: a LinkedIn developer app with the Community Management API product and its
  organization scopes (`r_organization_social`, and the admin scope that follower statistics
  need). Access has two review steps: a Development tier, then a Standard tier with a screencast.
  It's open only to registered legal businesses. The person who connects must be a super admin
  of the page. A rejected application means starting again with a new app. Every `/rest` call
  carries a `LinkedIn-Version` header, and LinkedIn sunsets each version after about a year, so
  the connector's version is bumped at least yearly. LinkedIn is understood to require the Community Management API to be the
  only product on its app, so the setup checklist plans a separate app from any LinkedIn Ads app;
  the connector PR confirms it. The setup checklist flags the review as
  slow.

### Google Merchant Center (merchant)

**What it gives.** The Merchant API's `reports:search` with MerchantQL over
`product_performance_view`: daily clicks, impressions, conversions and conversion value, by
marketing method (`ORGANIC` free listings or `ADS` Shopping ads), customer country, and for the
product cut, offer id and catalog attributes. The Content API for Shopping shut down on August
18, 2026, so only the Merchant API is in scope.

**Tables.**

- `wh.merchant_products` (dimension): `offer_id`, `title`, `brand`, `category_l1`…`l5`,
  `product_type_l1`…`l5`, `custom_label_0`…`4`, `updated_at`.
- `wh.merchant_performance_daily` (day, totals): key (`connection_id`, `date`,
  `marketing_method`, `customer_country`). `clicks`, `impressions` (`bigint`), `conversions`
  (`numeric`), `conversion_value` (`numeric(20, 6)`), `currency` (the value's `currencyCode`;
  micros divided exactly). `source_tz` is the Merchant Center account's zone, recorded on the
  connection. Restatement 60 days, the default (conversions land on the click's date, weeks later), 31-day
  request chunks, backfill as far as the API serves.
- `wh.merchant_product_daily` (day, re-cut): key adds `offer_id`, same measures. Treated as a
  re-cut, never totals, until Google documents whether it withholds low-volume products.

**Catalog.** Prefixed `listing_` so they never sum into paid `clicks` or organic `search_clicks`
(the catalog's rule for organic search, applied again).

| Metric                     | Kind                                             | Direction |
| -------------------------- | ------------------------------------------------ | --------- |
| `listing_impressions`      | sum, `marketing_method = 'ORGANIC'`              | up        |
| `listing_clicks`           | sum, `ORGANIC`                                   | up        |
| `listing_conversions`      | sum, `ORGANIC`                                   | up        |
| `listing_conversion_value` | sum, `ORGANIC`, converted per row before summing | up        |
| `listing_ctr`              | ratio `listing_clicks / listing_impressions`     | up        |
| `listing_conversion_rate`  | ratio `listing_conversions / listing_clicks`     | up        |

`ADS` rows are stored, because the product view shows free and paid together, but no catalog metric
binds them: they're the same Shopping clicks Google Ads already reports, and binding them would
count those twice. A query can still read them with a `marketing_method` filter.

**Efforts.** None. Products are a catalog, not campaigns. Shopping campaigns are already efforts
through Google Ads.

**Access for a self-hoster.** An OAuth client with the `content` scope (sensitive; same
verification and "In production" rules as YouTube), and a one-time developer registration of the
Google Cloud project with a Merchant Center account, without which every call fails as "not
registered". The connector's error says so and links the registration call. Shopify brands
usually have a Merchant Center account already through Shopify's Google & YouTube channel.

### HubSpot (CRM and email)

**What it gives.** The CRM search API returns contacts and deals with their properties and
timestamps: create date, lifecycle stage, original source, and for deals pipeline, stage, close
date, won or lost, and `amount_in_home_currency`. It holds no property history on that API, so a
record's stage is its stage now. The marketing email API returns each email's lifetime counters
(sent, delivered, opens, clicks, bounces, unsubscribes, spam reports) and its publish date. Search
stops at 10,000 results per query; Signal halves a slice until it fits, and throws on a single day
over the cap rather than undercount.

**Tables.** CRM data lands as records, because HubSpot has the timestamps and records let stage
changes reach all history, not only a trailing window.

- `wh.crm_contacts` (record): `contact_key` (a keyed hash of the HubSpot id, as Shopify customers;
  no name, email, phone or company), `created_at`, `report_date` (created in the brand's reporting
  zone), `report_tz`, `lifecycle_stage`, `original_source`, `became_customer_at` (nullable). Partitioned
  on `report_date`. Synced incrementally by `lastmodifieddate`; the load replaces each returned
  contact's row. Deletions and merges come from the CRM's archived list on each sync. That list
  keeps about 90 days and omits permanent (GDPR) deletes, so a weekly job also pages the contacts list endpoint (`/crm/v3/objects/contacts`,
  not search, which stops at 10,000) for every live contact id and deletes rows for ids no longer there. For a portal with millions of contacts that's tens of
  thousands of calls a week against the app's daily limit (open question 3).
- `wh.crm_deals` (record): `deal_id`, `created_at`, `created_report_date`, `closed_at`,
  `closed_report_date` (both nullable), `report_tz`, `pipeline_id`, `stage_id`, `is_closed`,
  `is_won`, `amount numeric(20, 6)`, `currency` (the portal's company currency, read from the
  account), `original_source`. Partitioned on `created_report_date`; synced like contacts.
- `wh.crm_pipelines` (dimension): pipeline and stage ids with their labels, so a renamed stage
  shows its new name on all history.
- **Marketing email reuses `wh.email_campaigns` and `wh.email_campaign_daily`** with
  `send_channel` `email`: one row per email, dated the portal-local day it was published,
  carrying its lifetime counters (`recipients` is HubSpot's `sent`). Restated for 60 days, as
  Klaviyo is, after which the counters freeze. HubSpot attributes no orders to an email, so
  this ADR makes `conversion_metric_id`, `conversions` and `conversion_value` nullable on
  `email_campaign_daily` (null: the provider doesn't attribute) instead of writing a false 0.
  The loader enforces that Klaviyo rows keep them filled; the table has no provider column for a
  database check to read. `currency` holds the portal's company currency.

**Catalog.**

| Metric              | Kind                                                  | Direction |
| ------------------- | ----------------------------------------------------- | --------- |
| `crm_contacts`      | sum: contacts with `report_date` in the period        | up        |
| `deals_created`     | sum, on `created_report_date`                         | up        |
| `pipeline_created`  | sum of `amount`, on `created_report_date`             | up        |
| `deals_won`         | sum, on `closed_report_date`, `is_won`                | up        |
| `deals_lost`        | sum, on `closed_report_date`, closed and not won      | down      |
| `deals_closed`      | sum, on `closed_report_date`, `is_closed`             | neutral   |
| `won_revenue`       | sum of `amount`, won, on `closed_report_date`         | up        |
| `deal_win_rate`     | ratio `deals_won / deals_closed`                      | up        |
| `average_deal_size` | ratio `won_revenue / won_deals_with_amount`, currency | up        |

`won_deals_with_amount` is an input counting won deals that have an amount, so deals with no
amount don't pull the average down. The email metrics (`delivered`, `opens`, `email_clicks`, `unsubscribes` and their rates) bind to
HubSpot through the existing email tables. `won_revenue` is not `revenue`: Shopify stays the
ground truth for store revenue, and a deal is not an order. Leads stay the brand's chosen key
events (ADR 0013); whether a HubSpot lifecycle stage can be chosen as one is an open question.

**Efforts.** Each HubSpot marketing email becomes an `email_campaign` effort through the existing
discovery job (ADR 0011), channel `email`. Deals and contacts don't; they're outcomes, not
marketing efforts.

**Access for a self-hoster.** No review. A HubSpot private app (or service key) in the brand's
portal with `crm.objects.contacts.read`, `crm.objects.deals.read`, `crm.schemas.deals.read` and
`content` for marketing email. Marketing email stats need Marketing Hub. The key is stored with
envelope encryption (ADR 0006) and checked against the portal id on every run, so a replaced key
from another portal can never mix two CRMs.

### Semrush (SEO rank and domain)

**What it gives.** Position Tracking returns, per tracked keyword, each day's position (or none
outside the top 100), visibility, estimated traffic and landing URL, with the keyword's tags and
search volume. A wide window costs no more than a narrow one, but each request bills 100 units per
keyword. `domain_rank_history` returns monthly organic and paid keyword counts, traffic and traffic
cost (USD). `backlinks_historical` returns monthly backlinks, referring domains and Authority
Score. Both monthly reports bill per line, so the connector asks only for the months the window
holds.

**Tables.** Provider-neutral, so Ahrefs or DataForSEO rank data lands in them later.

- `wh.rank_keywords` (dimension): `tracking_id` (the Semrush campaign: one location and device),
  `keyword`, `tags text[]`, `search_volume`, `updated_at`. Search volume is a property of the
  keyword, never summed over days.
- `wh.rank_keyword_daily` (day): key (`connection_id`, `date`, `tracking_id`, `keyword`).
  `position smallint` (null when not in the top 100: unranked is not 0 and not 101),
  `visibility numeric`, `estimated_traffic numeric`, `landing_url`. Only days Semrush harvested
  have rows. `source_tz` `utc`. Read weekly (Signal's cadence) with a 35-day window, so every day
  is still loaded.
- `wh.seo_domain_monthly` (month): key (`connection_id`, `date` (the 1st), `domain`, `database`).
  `organic_keywords`, `organic_traffic`, `organic_traffic_cost`, `paid_keywords`,
  `paid_traffic`, `paid_traffic_cost`, `currency` `USD`.
- `wh.seo_backlinks_monthly` (month): same key. `backlinks`, `referring_domains`,
  `authority_score`.

A Semrush connection is `own` or `competitor` (a connection setting). Catalog bindings read `own`
connections only; competitor rows are reachable through a `domain` dimension for comparison.

**Catalog.**

| Metric                | Kind                                                            | Direction |
| --------------------- | --------------------------------------------------------------- | --------- |
| `keywords_tracked`    | last: keywords with a row on the period's last harvested day    | neutral   |
| `keywords_ranked`     | last: of those, with a position                                 | up        |
| `keywords_top_3`      | existing, last: position ≤ 3                                    | up        |
| `keywords_top_10`     | existing, last: position ≤ 10                                   | up        |
| `average_rank`        | ratio `rank_position_sum / ranked_keyword_days` over the period | down      |
| `rank_visibility`     | ratio `visibility_sum / tracked_keyword_days`                   | up        |
| `rank_est_traffic`    | sum                                                             | up        |
| `organic_keywords`    | month, level                                                    | up        |
| `organic_traffic_est` | month                                                           | up        |
| `referring_domains`   | month, level                                                    | up        |
| `backlinks`           | month, level                                                    | up        |
| `authority_score`     | month, level                                                    | up        |

The keyword counts are levels: summed across days they'd be keyword-days, so the headline is the
last day. Average rank and visibility are means over keyword-days, ratios of sums, which is what
"average position this month" means. The monthly metrics follow ADR 0002: a result row that covers
exactly one stored month gets the value; any other gets null and a warning.

The ratios' inputs are catalog inputs, each a sum over `rank_keyword_daily`:
`rank_position_sum` (sum of `position` where it isn't null), `ranked_keyword_days` (rows with a
position), `visibility_sum` (sum of `visibility`) and `tracked_keyword_days` (all rows). Semrush Rank isn't
stored: it's a global ordinal and no aggregate of it means anything.

**Efforts.** None. Keywords and tags aren't campaigns. A technical SEO effort is made by hand and
targets a brand-wide metric (ADR 0011).

**Access for a self-hoster.** No review. A Semrush plan with API access (Business) and API units
bought on top; the key is the whole credential, stored per workspace with envelope encryption.
Position Tracking needs the projects set up in that Semrush account. The setup page shows the
expected weekly unit cost (keywords × 100 per run, plus a line per month for the monthly reports)
before the connection is saved.

### Catalog changes

All in `packages/semantic`, the shared contract this ADR asks to change:

- The metrics in the tables above, and bindings for the existing
  `followers_gained`, `keywords_top_3` and `keywords_top_10`.
- One aggregation beside `sum`, `last` and `ratio`: `cumulative`, a sum over all rows up to the
  period's last day, not only the period's (`reviews_total`, and the rating inputs). A rate may
  divide two cumulatives.
- An opt-in `pairedRows` flag on a rate whose two parts bind to the same table: the rate then
  counts only the rows (subject-days) where both parts are not null. YouTube and LinkedIn share
  `social_account_daily` and its bindings, so a provider-level rule couldn't tell them apart.
  Rates without the flag are unchanged, including every rate whose parts come from different
  tables (`roas`, `aov`, `cost_per_lead`, `cost_per_order`), where no single row holds both parts.
  It's set on `social_engagement_rate` and `social_average_view_duration`.
- A binding may combine a row's stored measures before summing. `followers_gained` reads only
  rows where its organic or paid column is not null (`Binding.rows`), so a row with neither is no
  data, not 0. `net_followers` skips rows where its per-row net is null.
- `last` takes the latest day per subject (connection, and tracking campaign or account), then
  sums across subjects. Today it takes the single latest day of the merged series, so two
  Semrush campaigns, or two YouTube channels, last read on different days would count only one.
- Bindings narrow rows with `Binding.filter` (marketing method, `is_won`), so a day with only
  excluded rows reads 0, not no data, and pick the `own` Semrush connections with
  `connectionIds`.

### Build order

1. **Merchant Center.** It serves Backcast's core audience: Shopify brands, most of whom already
   have an account through Shopify's Google channel. It's daily grain with no new aggregation, the
   smallest change, and its gate (developer registration) takes minutes.
2. **HubSpot.** Key-based with no review. Marketing email reuses the email tables and discovery,
   and the CRM tables make lead-gen brands reportable. The records model
   is the largest new design here, so it goes early, while Shopify's record loader is fresh.
3. **YouTube.** It creates the organic social tables, the `pairedRows` rates and the
   per-subject `last`, which `followers` needs as soon as a brand has two channels. Its OAuth
   setup matches what self-hosters already do for Google Ads and GA4.
4. **LinkedIn Pages.** It fills the same tables with impressions and clicks, and brings
   `social_engagement_rate`. Its Standard-tier review is slow,
   so the application is filed when this ADR is accepted, and the connector ships when it clears.
   Facebook Pages and Instagram follow on the same tables, under their own ADR.
5. **Google Business Profile.** Its access approval takes the longest, so the request is filed
   when this ADR is accepted and the build waits for approval. It brings the `cumulative`
   aggregation.
6. **Semrush.** It costs the user money per sync. It brings the month-grain read path and reuses the
   per-subject `last` that YouTube brought. Search Console already covers organic
   search for brands without a Semrush plan.

## Consequences

- Eighteen new `wh` tables, each with its migration, up and down tests and tenant isolation tests.
  Provider-neutral names mean Ahrefs, DataForSEO, Meta organic, TikTok and Salesforce extend tables
  rather than add them, but each extension still needs its own ADR for new columns.
- The `cumulative` aggregation, per-subject `last` and paired-rows rates touch the query compiler, targets and pacing. Cumulative and last metrics
  can't build toward a target day by day, so they get the sparkline view the plan describes, not
  the cumulative pace chart.
- Record grain for HubSpot and reviews keeps history right when stages change or reviews vanish,
  at the cost of incremental sync and delete handling in two more connectors.
- `email_campaign_daily` gains nullable conversion columns, a migration on an existing table.
  Queries that sum `conversions` already treat null as no data.
- Self-hosters face three Google gates (Business Profile approval, Merchant API registration,
  OAuth publishing and the 100-user limit), LinkedIn's two-tier Community Management review, and two paid plans (HubSpot Marketing Hub for email
  stats, Semrush Business and units). The setup checklist names each one, and flags Business
  Profile's and LinkedIn's as slow.
- No PRO code is involved, and no PRO hook is needed.

## Settled at acceptance

A maintainer accepted this ADR on December 9, 2026, with these answers to its open questions.

1. **HubSpot day.** Records are bucketed in the brand's reporting zone, like every other source.
2. **HubSpot leads.** A brand may choose a lifecycle stage as a lead, beside GA4 key events. That
   choice needs its own short ADR before it's built.
3. **Contact volume.** Contacts land as daily counts by stage and source, not a record per contact.
   It keeps personal data minimal and scales to large portals; stage changes outside the
   restatement window are given up.
4. **Review text.** Left out. Ratings and review counts are kept.
5. **Post efforts.** Videos and posts aren't discovered as efforts; the `social_post` link type
   waits for its UI.
6. **Semrush competitors.** A competitor is a list of domains saved on the brand, not a connection.
7. **Engagement definition.** `social_engagements` is reactions, comments and shares on every
   platform, with clicks apart and impressions as the rate's denominator, so the figure compares
   across platforms. Each platform's own engagement figure, where it has one, may be stored
   alongside but isn't this metric.
8. **Per-post organic stats.** Daily snapshots of lifetime counters come later, in their own ADR.
   Organic reporting starts at the account level.

Access to the Business Profile API and to LinkedIn's Community Management API is applied for as
soon as this ADR is accepted, because both reviews take weeks.

## Amended at build

1. **Merchant Center currency in the key.** `wh.merchant_performance_daily` and
   `wh.merchant_product_daily` add `currency_key` (the value's currency, `''` where there's none)
   to their keys. Google's docs don't say whether one segment combination can carry conversion
   values in two currencies; if it does, each currency is its own row, kept in its source currency
   and converted when read, instead of a sync that stops. A free listing row with no value from
   Google holds 0, like its conversions; Shopping and affiliate rows hold null.
2. **HubSpot contacts table.** Settled answer 3 made contacts daily counts, so `wh.crm_contacts`
   (record) is `wh.crm_contact_daily` instead: key (`connection_id`, `date`, `lifecycle_stage`,
   `original_source`), `contacts bigint`, `source_tz`, restated for 60 days. There's no
   `contact_key` or `became_customer_at`, and no weekly contacts-list job: counts hold no ids to
   reconcile.
3. **HubSpot days.** Settled answer 1 is met by giving a HubSpot connection the brand's reporting
   zone when it's made, as Google Sheets does, so contacts are counted on the brand's days, not
   the portal's. Deals are bucketed into the brand's zone at each load.
   Brands can't change their zone today; if that comes, a HubSpot connection's counts move only
   inside the restatement window.
4. **HubSpot deletions.** Deals deleted or merged away land as tombstones from the CRM's archived
   list on each sync, which keeps about 90 days and omits permanent deletes. Reconciling against
   the full set of live ids is an SDK capability, tracked in
   [#98](https://github.com/Backcast-HQ/backcast/issues/98).
5. **HubSpot marketing emails not loaded yet** (superseded by item 10). The HubSpot connector
   read contacts and deals only. HubSpot's API doesn't document whether `counters.open` and `counters.click` count
   recipients or events, or follow the portal's bot filtering, so they can't be summed with
   Klaviyo's, and counting HubSpot's delivered alone would skew open and click rates. Marketing
   emails wait on that definitions question, which ADR 0026 (proposed in
   [#110](https://github.com/Backcast-HQ/backcast/pull/110)) takes up, and are tracked in
   [#104](https://github.com/Backcast-HQ/backcast/issues/104).
6. **HubSpot deals and retention.** `wh.crm_deals` is kept whole under ADR 0025's retention
   (amended there): a deal counts on its creation day and closes months later. A deal's raw row is
   dated by its last change, with its creation instant beside it, so raw's limit never drops a deal
   that's still changing.
7. **YouTube's `(other)` follows the whole totals window.** Each `social_account_daily` load
   recomputes `(other)` for every day of its window, not only days 8 to 60, on the days the video
   stream has rows for and the totals report. For days 1 to 7 that gives what the connector
   computed from the same totals, and `(other)` then always equals the stored totals less the
   stored listed videos. A day the totals haven't reported yet keeps its `(other)`.
8. **YouTube formats and followers.** A video's format comes from YouTube Analytics'
   `creatorContentType` beside `video` in the top-videos report (`SHORTS` is `short`,
   `LIVE_STREAM` is `live`, `VIDEO_ON_DEMAND` is `video`, anything else none). If YouTube refuses
   that pairing, the read asks without it, and only live streams are named, from the video's live
   details. Google documents `subscriberCount` as rounded down to three significant figures for
   every caller, owners included, so YouTube's `followers` stays approximate; its daily gains and
   losses are exact.
9. **YouTube traffic sources.** Signal reads views and watch time by traffic source, and the
   maintainer approved keeping them: `wh.social_traffic_daily` (day, uncapped re-cut of
   `social_account_daily`), key adds `traffic_source` (YouTube's `insightTrafficSourceType`,
   lowercased) and `content_type` (`video`, `short`, `live`, `story`, `unspecified`; never null,
   as it's in the key), with `video_views` and `watch_minutes numeric` and `source_tz`. YouTube
   lists every source and type of a day, so the rows add up exactly to the account's views and
   watch time. It's restated over 60 days like the totals. The query dimensions
   `social.traffic_source` and `social.content_type` read it for `social_video_views` and
   `social_watch_minutes` (and so `social_average_view_duration`); another platform's accounts
   are left out with a `not_by_dimension` warning naming the platform.
10. **HubSpot marketing emails load (ADR 0026).** The connector's `marketing_emails` stream reads
    `GET /marketing/v3/emails?includeStats=true`, every page, and keeps each email with sends,
    dated the day it was published in the connection's zone, which is the brand's (item 3), not
    the portal's. It's restated for 60 days. The mapping writes `wh.email_campaigns` and
    `wh.email_campaign_daily` as `send_channel` `email`, with the three conversion columns null
    (migration 0101). A 403 (no Marketing Hub, or no `content` scope) reads no emails and leaves
    contacts and deals healthy; thousands delivered with no opens or clicks fails the read.
11. **LinkedIn Pages is its own connector and login, on a LinkedIn app of its own.**
    `@backcast/connector-linkedin-pages` (provider `linkedin-pages`) signs in through the
    workspace's `linkedin` app kind, like LinkedIn Ads, but through a second app: LinkedIn's docs
    say the Community Management API must be the only product on its app, so it can't share LinkedIn
    Ads' app, and a real app review is to confirm it. Both apps sit under the one LinkedIn row on
    Integrations, and the person picks the app when signing in. LinkedIn Ads' `/rest` client
    (version header, Rest.li 2.0, error sorting, refresh) is exported and reused, not copied.
    Following ADR 0052 section 6: the connection form says the app needs the Community Management
    API, with a link to the setup steps; Integrations names LinkedIn Pages as needing it until the
    workspace has a working LinkedIn Pages login; a sign-in LinkedIn refuses with
    `unauthorized_scope_error` comes back saying the app lacks the product, never "canceled"; and
    LinkedIn Ads logins on their own app are untouched.
12. **LinkedIn scopes.** `r_organization_social` (posts and share statistics),
    `rw_organization_admin` (follower statistics, `networkSizes` and the organization lookup) and
    `r_basicprofile` (the member's id, which keys the login). LinkedIn offers no read-only admin
    scope, so the sign-in says it asks for page admin access but never changes anything. Each
    stream names the scopes it needs; a 403 is checked against the token's scopes through
    LinkedIn's token introspection, and a needed scope that's gone asks for a fresh sign-in and
    stops only the streams that need it. With every scope in place, a 403 is lost access to the
    page.
13. **LinkedIn's organic gain is net.** LinkedIn's `organicFollowerGain` can go below zero, so it
    nets unfollows in: it lands in `followers_net_change` with `followers_gained` and
    `followers_lost` null, and `paidFollowerGain` in `followers_gained_paid`. So `followers_gained`
    for LinkedIn is its paid gains, as this ADR foresaw, and `net_followers` is the organic gain
    plus paid gains. Comparing it with `networkSizes` from one day to the next waits for a real
    page (the connector is Beta until then); if the gain turns out gross, it moves to
    `followers_gained`.
14. **LinkedIn's streams.** `page_daily` reads both statistics finders by `DAY`, 31 days a
    request, lag 1 day, restated 60 days, backfilled 364; a day either finder reports is a row,
    the other's columns 0, and a count an element leaves out is 0. Unique impressions and
    LinkedIn's engagement rate aren't stored. Its rows carry the posts published that day into
    `wh.social_posts`, names only: the post's URN as its id (`urn:li:share:…` or
    `urn:li:ugcPost:…`, which its statistics are asked by), the commentary with LinkedIn's little
    text format undone (hashtags as `#word`, mentions as the name), cut to 300 characters, the
    publish time, and a format of `image`, `video`, `document`, `carousel`, `link`, `poll`,
    `reshare` or `status`. Drafts and dark posts (made for ads, never in the feed) are left out.
    The post list is read newest created first, back 92 days past the window, for posts scheduled
    ahead. `page_followers` is a snapshot: `networkSizes` dated the day read, with the page's name
    and vanity name (`handle`) into `wh.social_accounts`; `posts` is null.
15. **LinkedIn in the catalog.** `SOCIAL_REPORTED_BY` names `linkedin-pages` the one source of
    `impressions`, `clicks` and `followers_gained_paid` (YouTube, which never filled them, stops
    being their listed source), adds it to `comments`, `shares` and `social_engagements`, and lists
    `followers_lost`'s sources without it. `social_engagement_rate` therefore answers for LinkedIn
    Pages. No metric, table or column changed.
16. **LinkedIn post snapshots follow.** ADR 0052's `wh.social_post_snapshot` stream for LinkedIn
    isn't in this build. It reads the posts `postsByDay` lists, by URN, through
    `organizationalEntityShareStatistics` with `shares=List(…)` and `ugcPosts=List(…)` and no time
    range (lifetime counters), needing `r_organization_social`, which `page_daily` needs too.
17. **Semrush's tables carry a role, and competitors live on the brand.** Settled answer 6 makes a
    competitor a domain saved on the brand, so there's no `own` or `competitor` connection setting:
    `brands.seo_competitors` (up to 10 lowercase hosts, migration 0110) holds the list, and each
    Semrush connection's config holds a copy (`competitors`), written in the same transaction
    whenever the list changes (the connection's **SEO settings** page) and when the domain is
    connected, so a change reads the new domains' history. `wh.seo_domain_monthly` and
    `wh.seo_backlinks_monthly` add `role` (`own` or `competitor`) beside `domain`; the catalog
    reads `own` rows, and the `seo.domain` breakdown reads every row, each domain its own row.
    `seo.market` and `rank.keyword` are breakdowns too.
18. **Month grain in the query.** The monthly metrics are `monthly` catalog inputs read on the
    `byPeriod` path with `period: "month"` bindings: a result row answers only one whole calendar
    month holding exactly one stored row (one connection, domain and market); two markets, two
    domains, a range of months, a week or the month in progress answer null with `not_by_period`.
    A month with no row, or a null figure, is no data: monthly inputs take no zero fill.
    `tracked_keyword_days` isn't built: ADR 0036 replaced it with `visibility_keyword_days` before
    anything read it.
19. **What the monthly streams read.** `domain_monthly` (`domain_rank_history`, columns
    `Dt,Or,Ot,Oc,Ad,At,Ac`) and `backlinks_monthly` (`backlinks_historical`, `target_type`
    `root_domain`) run weekly over the month before and this one, a day behind, and write only
    months that are over; a backfill reads 12 months. Semrush lists both newest first with no date
    filter, so a read pages back from the newest line only until it passes its window, and pages
    bought in the process are kept six hours, so a backfill's windows don't buy newer lines again.
    `domain_rank_history`'s line dated the 15th is its month's figure. Backlink points may come
    weekly (the reference's example is), so each month takes its latest point. Both assumptions
    wait on a real account; the connector is Beta until then.
20. **Position Tracking.** Projects are listed with `filter=all` (100 units) and the campaigns of
    those whose domain is the connection's (100 units each) are read with
    `tracking_position_organic` and no `url`, so each date's map holds the campaign's own target. A
    position outside 1 to 100 (`0`, `-`, absent) is null. History is one extra 30-day read
    (`backfillDays` 64), since every read bills each keyword whatever its range. With no campaign
    for the domain, the stream fails with words saying so, which Connections and Health show for
    that stream, and the monthly streams carry on.
21. **Units.** Before each read, a stream asks Semrush for the key's balance (free) and doesn't
    start a read it can't pay for: it waits a day as `quota_exhausted`. Semrush's own unit errors
    (`ERROR 131`, `132`, `134`) wait the same way; `ERROR 130` (no API) and `133` (market not in
    the plan) fail the stream with words saying which. There's no per-connection budget: ADR
    0036's is Ahrefs'. The setup page can't know a domain's tracked keywords before it's
    connected, so the account picker states the cost per domain and per tracked keyword, and the
    connection's **SEO settings** shows the estimate from its domains and the keywords its last
    read listed.
22. **API version.** Semrush lists the Standard and Projects API v3 as deprecated in favor of v4,
    which needs a key of its own, with no end date. The connector reads v3 and moves when a date is
    set.
23. **Post permalinks** ([ADR 0054](0054-post-permalinks.md), migration 0117). `wh.social_posts`
    gains `permalink`, nullable `text` checked to be `https://` and at most 2,048 characters:
    the address Instagram and organic TikTok give for a post. YouTube and LinkedIn leave it null.
