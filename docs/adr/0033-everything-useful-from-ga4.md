# 0033. Everything useful from GA4

- Status: Accepted (2026-12-12)
- Amends: [0002](0002-warehouse.md) (wider GA4 facts, new GA4 re-cuts, and users stored at their
  own period), [0009](0009-semantic-layer-and-query-api.md) (more `web.` dimensions, and how a
  query reads a measure stored by period) and [0032](0032-breakdowns-and-landed-metrics.md)
  (`web.campaign` and the rest of the GA4 breakdowns it left for later). Adds to the metric catalog
  ([0004](0004-core-data-model.md)).
- Date: 2026-12-11
- Issue: [#185](https://github.com/Backcast-HQ/backcast/issues/185)

## Context

Backcast pulls three GA4 reports: sessions by channel group, source and medium (six measures),
key events by channel group and event name, and the geography re-cut (ADR 0031). A marketing team
reports on far more of GA4 than that. The maintainer's instruction is to pull everything useful,
with Signal, the maintainer's current app, as the floor.

### What Signal does

- **Base measures**, per day and channel group: sessions, total users, new users, conversions (key
  events), event count, ecommerce purchases, purchase revenue, page views, add-to-carts, checkouts
  and engaged sessions. Funnel reports (views, add-to-carts, checkouts, purchases) need the middle
  of the funnel, so it's in the base.
- **Re-cuts by more keys**, each its own grain because adding a key to a grain changes every
  stored row's identity: geography; campaign name (`sessionCampaignName`) with channel group, and
  again with medium; landing page; device and new versus returning, with the session source
  keys; event name, by page and by session source.
- **Items**, by item brand: items viewed, added to cart, checked out and purchased, and item
  revenue. GA4 refuses to pair an item dimension with a session or event metric, so items are
  their own grain with item metrics only.
- **Users** (`activeUsers`) and engaged time are a grain of their own, summed by day over the
  same keys as the tool Signal replaced. Signal knows the sum overcounts: a user who visits on two
  days is two users.
- **Event value** (`eventValue`), by event name and session source, for a site that sends
  purchase values as an event parameter without GA4 ecommerce.
- Optional grains created per property on request: form events by a registered `form_id`
  custom dimension, sessions by the key event's channel, sessions by city.

### What GA4's Data API allows, and costs

- At most 10 metrics and 9 dimensions per request. A request is charged in **property tokens**:
  a Standard property has 200,000 a day, 40,000 an hour, and 14,000 per project an hour; at most
  10 requests at once; and 120 an hour that may be thresholded (those with user or demographic
  fields). Analytics 360 has ten times as many tokens. Most requests cost under 10 tokens; cost
  grows with the rows and days a request reads, so a high-cardinality report over a long range
  costs most. Every response can report what it cost (`returnPropertyQuota`), which the connector
  already logs.
- Each response says whether it was sampled, thresholded (rows withheld to protect privacy) or
  folded past the cardinality limit into an `(other)` row. The connector already reads a sampled
  multi-day report again one day at a time, and logs the rest.
- `landingPage` and `pagePath` carry no query string. `landingPagePlusQueryString` and
  `pagePathPlusQueryString` do, and a query string can carry an email address or a token.
- `activeUsers` and `totalUsers` are distinct counts. A week's users aren't the sum of its days',
  nor a channel group total the sum of its groups'. GA4 computes them for whatever dimension
  values a request names, including `isoYearIsoWeek` and `yearMonth`.
- `newUsers` counts first visits, so it adds up across days and groups.

## Decision

Pull every GA4 measure a team plausibly reports on, at daily grain, as re-cuts of one base report
in the shape ADR 0031 set for geography. Users are the one measure stored at its own period.

### The base report gains the funnel, new users and events

`sessions_by_channel_daily`, keyed by channel group, source and medium, gains seven measures, to
thirteen in all (two requests of up to ten metrics, joined on their keys as now):

| GA4 metric           | Column             | Notes                                                                   |
| -------------------- | ------------------ | ----------------------------------------------------------------------- |
| `newUsers`           | `new_users`        | First visits: adds up across days and groups                            |
| `eventCount`         | `event_count`      | Every event, automatic ones included                                    |
| `addToCarts`         | `add_to_carts`     | `add_to_cart` events                                                    |
| `checkouts`          | `checkouts`        | `begin_checkout` events                                                 |
| `ecommercePurchases` | `purchases`        | `purchase` events                                                       |
| `purchaseRevenue`    | `purchase_revenue` | Exact decimal in the property's currency; net of GA4's refunds          |
| `eventValue`         | `event_value`      | The sum of every event's `value` parameter; base and events re-cut only |

The six existing measures stay. The columns are added to `wh.web_sessions_daily`, and all but
`event_value` to the geography re-cut `wh.web_geo_daily` (ADR 0031). Every re-cut's measures are
the base's or a subset of them, as the connector SDK requires of a re-cut, so `eventValue` is on
the base: the events re-cut splits it by name. They're nullable: a row loaded before this ADR has none until its window is synced
again, and a null there is no data, never 0. The base's row key doesn't change, so no row's
identity does.

### New re-cuts

Each is a stream with `cutOf: "sessions_by_channel_daily"`, read only when a query needs one of
its keys, never summed with the base (ADR 0002, 0032). Each is a new `wh` table, partitioned by
month, with RLS (`workspace_isolation` and `system_all`), like every fact table.

| Stream               | Table                       | Keys (GA4 dimensions)                                                                                      | Measures                                                               |
| -------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `campaign_daily`     | `wh.web_campaign_daily`     | `sessionCampaignName`, `sessionCampaignId`, `sessionSource`, `sessionMedium`, `sessionDefaultChannelGroup` | The base's twelve                                                      |
| `device_daily`       | `wh.web_device_daily`       | `deviceCategory`, `newVsReturning`, `sessionDefaultChannelGroup`                                           | The base's twelve                                                      |
| `landing_page_daily` | `wh.web_landing_page_daily` | `landingPage`, `sessionDefaultChannelGroup`                                                                | The base's twelve                                                      |
| `page_daily`         | `wh.web_page_daily`         | `pagePath`, `sessionDefaultChannelGroup`                                                                   | `screenPageViews`, `eventCount`, `keyEvents`, `userEngagementDuration` |
| `events_daily`       | `wh.web_event_daily`        | `eventName`, `sessionDefaultChannelGroup`                                                                  | `eventCount`, `keyEvents`, `eventValue`                                |

- **Campaign** is the session's UTM campaign, or the Google Ads campaign when auto-tagged, with
  its id where GA4 has one. It carries source and medium too, so "paid sessions by campaign" and
  "sessions by campaign from one source" need no second re-cut. It's `web.campaign`, apart from
  the ad platforms' `campaign_name` (ADR 0032): a UTM campaign isn't a platform campaign, and
  nothing joins the two.
- **Device** is GA4's `deviceCategory` (`desktop`, `mobile`, `tablet`, `smart tv`), and new versus
  returning is GA4's `newVsReturning` (`new`, `returning`, or `(not set)`). Sessions split by
  either add up to the base's, as GA4 assigns each session one of each.
- **Landing page** is the path the session began on, `landingPage`, without the query string.
  Each session has one, so every session measure splits.
- **Page** is `pagePath`, without the query string. Only measures of events on the page split by
  it: page views, events, key events and engagement time. A session visits many pages, so
  sessions, users and the ecommerce counts aren't on it, and a query for them by page has no data
  (`not_by_dimension`, as ADR 0032 defines).
- **Events** are every event by name, with its count, key event count and value. GA4's
  `eventValue` is the sum of the `value` parameter, so a site that sends a purchase value without
  ecommerce still reports one. The existing `key_events_daily` stays as it is, for leads (ADR
  0013); the two are never summed.
- **No query strings, ever.** Page paths and landing pages are read without them, and the
  connector also cuts anything from `?` or `#` on in case a property rewrites paths to keep them.
  A path is at most 500 characters; a longer one is cut there.
- **No tokens or customer ids in a path, either.** Shopify puts some in the path itself: password
  reset and account activation links (`/account/reset/<customer id>/<token>`), order status pages
  (`/<shop id>/orders/<token>`) and checkouts (`/checkouts/cn/<token>`). The connector stores any
  such segment, and any segment that looks like an id or token (a long run of digits, or a long,
  digit-heavy string), as `:id`, so those pages still group together.

**Caps.** Landing pages and pages can run to tens of thousands a day. Like Search Console's query
re-cut (ADR 0032), each keeps at most **2,000** rows per day, the most viewed (pages) or the most
sessions (landing pages), and folds the rest into one row per day and channel group with
`folded = true` and the path `(other)`, which no real path can be (a path starts with a slash),
so the key is the path and channel group. A folded row counts toward no `web.page` or `web.landing_page`
group or filter, so a range's pages add up to less than its total, and the docs say so. The cap
keeps the warehouse and the token cost bounded; a team ranking pages never needs the tail.
GA4's own `(other)` row, which it folds past its cardinality limit, is stored the same way.

### Items

`items_daily` into `wh.web_item_daily`, keyed by `itemId`, `itemName`, `itemBrand` and
`itemCategory`, with `itemsViewed`, `itemsAddedToCart`, `itemsCheckedOut`, `itemsPurchased` and
`itemRevenue`. Item-scoped data has no channel or session keys (GA4 won't pair them), so it's not
a re-cut of anything: it has its own inputs, which never add into the base's. Capped at 2,000
items a day by items viewed, the tail folded as above. An item name is a product name, not
customer data.

### Users, stored by their own period

Three streams, each with GA4's distinct users for its whole period, so nothing ever sums users
across days:

| Stream          | Grain | Table                  | Period key                      |
| --------------- | ----- | ---------------------- | ------------------------------- |
| `users_daily`   | day   | `wh.web_users_daily`   | `date`                          |
| `users_weekly`  | week  | `wh.web_users_weekly`  | `isoYearIsoWeek`, Monday's date |
| `users_monthly` | month | `wh.web_users_monthly` | `yearMonth`, the 1st            |

- Each row has `active_users` (GA4's Users, `activeUsers`), `total_users` (`totalUsers`) and
  `returning_users` (`activeUsers` where `newVsReturning` is `returning`), by channel group and
  for the whole property. The whole-property row has a null channel group: it isn't the sum of
  the groups. Four small requests per stream: users by channel group, users in total, returning
  users by channel group, returning users in total.
- `date` is the period's first day, so the warehouse's delete-and-insert by window works
  unchanged: a week or month stream's window starts on a period's first day (the SDK's
  `periodStart`). The current period is re-read every run until it's complete.
- Weeks are ISO weeks, starting Monday, the query API's weeks.
- **How a query reads them.** A users metric's binding names a table per period. A result row
  gets a value only where it covers exactly one stored period: a day, a whole Monday-to-Sunday
  week, or a whole calendar month, at that granularity. A `total` row gets one only when its
  range is exactly one of those. Any other row (a partial week at the range's edge, the last 30
  days in total) is null with a new warning, `not_by_period`, saying the measure can't be added
  up across its periods. This is ADR 0002's rule for non-daily facts, built here for the first
  time; Meta's weekly reach can use it later.
- **Breakdowns.** Users split by `web.channel_group` only, reading the channel group rows. Any
  other breakdown, or a filter naming more than one channel group, is `not_by_dimension`: summing
  two groups' users counts someone in both twice.
- **New users** are the base's `new_users`, a daily sum like sessions, so they split by every
  re-cut's keys.

### The sync stays inside GA4's quota

Per property and daily run, with a seven-day restatement window:

| Report                                          | Requests                                     |
| ----------------------------------------------- | -------------------------------------------- |
| Base, geography, campaign, device, landing page | 2 each (12 or 13 metrics in two groups) = 10 |
| Page, events, key events, items                 | 1 each = 4                                   |
| Users by day, week and month                    | 4 each = 12                                  |

About 26 requests, a few hundred tokens a day against 200,000, and none more than one page
unless a property has over 100,000 rows in a window. The 12 user requests are the only ones GA4
may threshold, well under 120 an hour. Each stream reads a window once a run, with the
connector's existing concurrency of 2 per property, so a sync never holds more than 2 of GA4's 10
concurrent requests.

- **Backfill** reads 365 days in 30-day chunks, three chunks a run (the SDK's defaults). The
  high-cardinality reports (landing page, page, items) are the costliest; a 30-day chunk of each
  is one request whose cost the connector logs, and a property that runs low on hourly tokens
  gets GA4's `429` with a retry time, which the connector already honors (`retryAfterSeconds`).
- The connector logs every response's token cost and remaining tokens, as now. A property out of
  daily tokens answers `429`, and the connector already waits until GA4 resets the quota at
  midnight Pacific time (`nextPacificMidnight`), so a sync never spends a property's quota down by
  retrying. Each stream syncs on its own, so the base and users keep syncing when an expensive
  re-cut is the one waiting.
- What Backcast doesn't pull costs nothing: no city, no cross-product of every key, no unsampled
  or realtime reports.

### Catalog

Every rate is a ratio of sums, never a stored rate, never an average of daily rates.

**Inputs (base, and every re-cut that carries them)**

| Key                    | Label                  | Definition                                          | Unit, direction |
| ---------------------- | ---------------------- | --------------------------------------------------- | --------------- |
| `new_users`            | New users              | sum(`new_users`)                                    | count, up       |
| `event_count`          | Events                 | sum(`event_count`)                                  | count, neutral  |
| `add_to_carts`         | Add to carts           | sum(`add_to_carts`)                                 | count, up       |
| `checkouts`            | Checkouts              | sum(`checkouts`)                                    | count, up       |
| `web_purchases`        | Site purchases (GA4)   | sum(`purchases`)                                    | count, up       |
| `web_purchase_revenue` | Purchase revenue (GA4) | sum(`purchase_revenue`), in the property's currency | currency, up    |
| `engagement_seconds`   | (internal)             | sum(`user_engagement_seconds`)                      | count, neutral  |
| `bounced_sessions`     | Bounced sessions       | sum(`sessions` − `engaged_sessions`)                | count, down     |
| `event_value`          | Event value (GA4)      | sum(`event_value`), base and events                 | currency, up    |

**Items (items table only)**

`items_viewed`, `items_added_to_cart`, `items_checked_out`, `items_purchased` (counts, up) and
`item_revenue` (currency, up).

**Users (period tables only)**

`web_users` (Users, `active_users`), `web_total_users` (Total users) and `web_returning_users`
(Returning users): counts, up, `additive: false`, read by period as above.

**Rates**

| Key                       | Label                               | Definition                               | Unit, direction  |
| ------------------------- | ----------------------------------- | ---------------------------------------- | ---------------- |
| `web_bounce_rate`         | Bounce rate                         | `bounced_sessions` / `sessions` × 100    | percent, down    |
| `average_engagement_time` | Average engagement time per session | `engagement_seconds` / `sessions`        | seconds, up      |
| `views_per_session`       | Views per session                   | `page_views` / `sessions`                | ratio, up        |
| `events_per_session`      | Events per session                  | `event_count` / `sessions`               | ratio, neutral   |
| `web_add_to_cart_rate`    | Add-to-cart rate                    | `add_to_carts` / `sessions` × 100        | percent, up      |
| `web_checkout_rate`       | Checkout rate                       | `checkouts` / `sessions` × 100           | percent, up      |
| `web_purchase_rate`       | Site conversion rate (GA4)          | `web_purchases` / `sessions` × 100       | percent, up      |
| `cart_to_purchase_rate`   | Cart-to-purchase rate               | `web_purchases` / `add_to_carts` × 100   | percent, up      |
| `web_aov`                 | Average purchase value (GA4)        | `web_purchase_revenue` / `web_purchases` | currency, up     |
| `web_revenue_per_session` | Revenue per session (GA4)           | `web_purchase_revenue` / `sessions`      | currency, up     |
| `new_user_share`          | New user share of sessions          | `new_users` / `sessions` × 100           | percent, neutral |
| `item_purchase_rate`      | Item view-to-purchase rate          | `items_purchased` / `items_viewed` × 100 | percent, up      |

- **Bounce rate** is GA4's own definition, the sessions that weren't engaged, as a share of
  sessions: a ratio of counts, the complement of `web_engagement_rate`.
- **Average engagement time** is per session, a ratio of sums. GA4's own "average engagement time"
  is per active user, which would divide by users that can't be summed over a range; per session
  is the one that's right over any range and any breakdown. A new unit, `seconds`, shows it as
  minutes and seconds. The label says "per session" so no one mistakes it for GA4's.
- **GA4's purchases and revenue never add into `orders` or `revenue`.** Shopify is the ground truth
  for sales; GA4 misses ad-blocked and server-side orders. They're `web_` metrics, beside the
  existing `web_total_revenue`. `purchase_revenue` is ecommerce only; `web_total_revenue` also has
  subscriptions and ad revenue.
- **Event value** is in the property's currency, as GA4 reports it. A property can send `value`
  on events that aren't money; the docs say to read it as money only where the site sends money.
- **Conversions by type** (AGENTS.md, ADR 0009): `add_to_carts`, `checkouts` and `web_purchases`
  are each one event type. Key events by name come from the events table (below).

### Dimensions

Added to `BUILT_IN_DIMENSIONS` and `COLUMN_DIMENSIONS`, under ADR 0032's `web.` family:

| Key                    | What it is                                    | Read from                                     |
| ---------------------- | --------------------------------------------- | --------------------------------------------- |
| `web.campaign`         | The session's campaign name                   | `wh.web_campaign_daily`                       |
| `web.device`           | `desktop`, `mobile`, `tablet`, `smart tv`     | `wh.web_device_daily`                         |
| `web.new_vs_returning` | `new` or `returning`                          | `wh.web_device_daily`                         |
| `web.landing_page`     | The path a session began on                   | `wh.web_landing_page_daily` (not folded rows) |
| `web.page`             | A page's path                                 | `wh.web_page_daily` (not folded rows)         |
| `web.event_name`       | The event's name, `purchase`, `generate_lead` | `wh.web_event_daily`                          |
| `web.item_name`        | The item's name                               | `wh.web_item_daily` (not folded rows)         |
| `web.item_brand`       | The item's brand                              | `wh.web_item_daily`                           |
| `web.item_category`    | The item's category                           | `wh.web_item_daily`                           |

- Each base input (sessions, page views, engaged sessions, key events, GA4 revenue, and the new
  ones above) names its re-cuts, in order: the base, then geography, campaign, device, landing
  page, page, events. A query reads the first that has every dimension it uses, never two
  (ADR 0032). `web.campaign` with `web.source` reads the campaign re-cut; `web.device` with
  `geo.region` has no re-cut and is `not_by_dimension`.
- `key_events` and `event_count` split by `web.event_name` through the events table, so "key
  events by name" is one query. `leads` still reads the key events re-cut, unchanged.
- Item inputs split only by the three item dimensions; every other input by none of them.
- GA4's `(not set)` is null, shown as "(not set)", as ADR 0032 says. A report labels them
  Campaign (site), Device, New or returning, Landing page, Page, Event, Item, Item brand and Item
  category.

### Demo data

The demo generator writes every new column and table, from its own invented store: a funnel
whose rates look like a real store's, a few dozen invented pages and products, invented campaign
names, and users that are fewer over a week than the sum of its days.

## Consequences

- Reports can show the ecommerce funnel, new and returning users, engagement, bounce rate, top
  landing pages and pages, events and key events by name, campaign (UTM) performance, device
  split and product performance from GA4, matching Signal's GA4 grains except the per-property
  optional ones.
- Beats Signal on users: Signal sums daily users; Backcast stores GA4's own distinct count for
  each day, week and month, and says so instead of answering a sum where it can't.
- Five new re-cut tables, an item table, three users tables, and seven columns on two tables: migrations
  0063 and 0066, with up and down tests and a tenant isolation test for each new query path.
- A daily sync makes about 26 GA4 requests per property instead of 4. Still a small share of the
  quota, logged per response.
- The catalog grows by 29 metrics and the query API by 9 dimensions, all additive to `/v1`.
  `seconds` is a new metric unit, also additive.
- Reading a measure stored by period is new to the semantic layer. It's built once, for users,
  and Meta's weekly reach can use it.
- Rows loaded before this ADR have nulls in the new columns until a backfill rereads them. The
  new streams backfill from scratch (365 days), and so, once, do the base and geography (below).

- **One reload, accepted with this ADR (2026-12-12).** The widened base and geography streams
  re-read their whole backfill once, so the new funnel columns have a year of history and not
  seven days: migration 0063 clears `backfilled_from` on those two streams of every GA4
  connection, as a config change does today. About 26 extra requests per property, once.

## Open questions

- Form events by a property's own `form_id` custom dimension, sessions by the key event's
  channel, and city stay out: each needs a per-property setting, and none is a default in
  Signal either. A later ADR can add per-property custom dimensions.
- Items have no channel. If GA4's compatibility check allows `sessionDefaultChannelGroup` with
  item metrics for a property, an item-by-channel re-cut can follow.
