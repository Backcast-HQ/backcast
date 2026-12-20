# 0032. Breakdowns and metrics for data already landed

- Status: Accepted (2026-12-11)
- Amends: [0002](0002-warehouse.md) (Meta's action counts read from the conversion re-cut),
  [0009](0009-semantic-layer-and-query-api.md) (more built-in dimensions, and how a binding
  declares which it has), [0019](0019-reports-and-the-report-builder.md) (the breakdowns a
  report module can pick) and [0023](0023-paid-ad-engagement.md) (a rate can pair its parts by
  platform). Adds to the metric catalog ([0004](0004-core-data-model.md)).
- Date: 2026-12-11
- Issue: [#185](https://github.com/Backcast-HQ/backcast/issues/185)

## Context

Backcast has to report at the level of Signal, the maintainer's current app. An audit of the two
found that much of what Signal reports is already in Backcast's warehouse, and only the query layer
can't reach it:

- **Breakdowns.** A query can group or filter by `platform`, `campaign_name` or a custom dimension,
  and the last two split only campaign-level ad metrics. Every one of Signal's report starters
  breaks down by something else: sessions by channel, organic search by query. GA4's channel group,
  source and medium are columns of `wh.web_sessions_daily`; Search Console's query is the whole of
  `wh.search_query_daily`, and its device a column of `wh.search_device_daily`. None is reachable.
- **Metrics.** Columns no catalog metric reads: GA4's `engaged_sessions`, `total_revenue` and
  `key_events` (leads read the key event re-cut, never this column); Search Console's
  `position_impressions`; Google Ads' `conversions` and `conversions_value`; Klaviyo's
  `recipients`, `bounced`, `conversions` and `conversion_value`; and Meta's `link_click`,
  `post_engagement`, `lead` and `schedule_total` action rows in `wh.ad_conversion_action_daily`,
  stored and never surfaced.

### What Signal does

- **Channel.** GA4's base grain is per day by `sessionDefaultChannelGroup`, source and medium.
  Reports split sessions, purchases and revenue by channel.
- **Search Console** has a query grain, and a Queries table in its organic search report.
- **Engagement rate** is `engagedSessions / sessions`, a ratio of sums. GA4 reports the rate itself,
  so Signal stores the count and divides.
- **Average position** is `positionImpressionWeighted / impressions`: the position is stored
  weighted by impressions, so the mean over any range is a ratio of sums.
- **Paid conversions** is Google Ads' `conversions` (primary actions) plus Meta's and TikTok's
  purchases. CPA is `cost / paidConversions`, conversion rate `paidConversions / paidClicks`, and
  ROAS `conversionsValue / cost`, where conversion value is Google's `conversionsValue` plus Meta's
  and TikTok's purchase value. Signal deliberately keeps GA4's conversions out of all three: an
  ad-driven purchase is in both GA4's count and the platform's, so a blend roughly doubles it.
- **Meta** reads `link_click` as link clicks, `post_engagement` as engagements, `lead` as leads,
  and `schedule_total` (from the `conversions` array) as appointments scheduled. Leads and
  appointments stay separate: for one brand a booking is the lead, for another the standard `lead`
  event is, and summing them would count some people twice. Google Ads has no lead total: leads
  there are a segment of its conversion actions, which Signal leaves to each brand.
- **Klaviyo** recipients, bounces and conversions are measures of their own, never summed into
  anything cross-platform.

## Decision

### Breakdowns

The query API's `group_by` and filter `dimension` gain these built-in dimensions, alongside
`platform`, `campaign_name` and custom dimensions:

| Key                 | What it is                                             | Read from                                         |
| ------------------- | ------------------------------------------------------ | ------------------------------------------------- |
| `web.channel_group` | GA4's session default channel group ("Paid Search")    | `wh.web_sessions_daily`, `wh.web_key_event_daily` |
| `web.source`        | GA4's session source ("google")                        | `wh.web_sessions_daily`                           |
| `web.medium`        | GA4's session medium ("cpc")                           | `wh.web_sessions_daily`                           |
| `search.query`      | The Search Console query                               | `wh.search_query_daily`                           |
| `search.device`     | Search Console's device: `DESKTOP`, `MOBILE`, `TABLET` | `wh.search_device_daily`                          |

- **Names.** A new key has a dot, after the family of facts it splits (`web.` for site analytics,
  `search.` for organic search), so it can never be a custom dimension's key (those have no dots)
  and no brand's existing query changes meaning. The family names the kind of fact, not the vendor,
  so another analytics source can fill `web.` later.
- **Each binding declares its dimensions.** A binding (ADR 0009) names the column it reads for
  each dimension it has. `platform` is every binding's; `campaign_name` and custom dimensions are
  every binding with a campaign, as now. A binding may also name a **re-cut** binding for a
  dimension it lacks: Search Console's inputs read `wh.search_device_daily` for totals and
  `wh.search_query_daily` only when a query groups or filters by `search.query`, never both, as
  ADR 0002 requires of a re-cut.
- **A metric split by a dimension its source lacks has no data.** An input splits by a query's
  dimensions only when every one of its bindings (or that binding's re-cut) has all of them.
  Otherwise its values are null, never 0, with the `not_by_dimension` warning, as campaign
  dimensions work today; when no metric in the query can split, there are no rows. So sessions by
  `search.query`, spend by `web.channel_group` and leads by `web.source` (key events land by
  channel group only) answer null and say why.
- **Search Console's query re-cut** has a per-day cap, past which the tail is folded into one row
  (`folded`). The folded row is left out of `search.query` groups and filters: it's no query. So,
  as in Search Console's own Queries report (which also omits anonymized queries), the queries of a
  range add up to less than its total, and the docs say so. The query table has no device, so
  `search.query` and `search.device` together answer null.
- **Values** are the source's own text. GA4's `(not set)` and an empty value are null, shown as
  "(not set)" like any other dimension's missing value. GA4's `(none)` (the medium of direct
  traffic) is a real value and stays.
- **Not landed, so not here.** GA4's session campaign name (Signal's `campaign`, used for goal and
  source taxonomies), device and landing page, and Search Console's page and country, need the
  connectors to pull them first. When GA4's campaign name lands it becomes `web.campaign`, apart
  from the ad platforms' `campaign_name`: a UTM campaign isn't a platform campaign. Country and
  region are ADR 0031's.
- **Reports.** A report module's breakdown (ADR 0019) offers the new dimensions with the brand's
  custom ones, labeled for people: Channel, Source, Medium, Search query, Search device.

### Pairing a rate by platform

ADR 0023 pairs a rate's parts by row: cost per video view reads only the spend of rows that report
video views. That needs both parts on one table. Ad conversions and Meta's actions are partly on
the conversion re-cut, so a binding may instead name the **platforms** it reads, and a paired part
whose other input's bindings all name platforms reads only those platforms' connections. Cost per
ad conversion then divides the spend of Google Ads, Meta and TikTok accounts by their conversions,
never LinkedIn's spend over nobody's conversions. This beats Signal, whose CPA divides all spend.

- An input pairs by platform when **every** one of its bindings names its platforms, Google's
  binding on the campaign facts included. A paired part then reads only the connections of the
  union of those platforms. Otherwise ADR 0023's same-table row pairing applies, unchanged.
- A connection of a named platform with spend and no landed action rows stays in: its campaign
  facts mark the days it reported, so its conversions are 0 there, not missing (below).
- A binding that names platforms reads only those platforms' connections, resolved when the query
  runs. So the re-cut bindings below never read Google's rows, whose `PURCHASE` and
  `SUBMIT_LEAD_FORM` categories come from `all_conversions` and would count Google's conversions a
  second time.
- `ad_conversion_rate` divides by `clicks`, which for Meta is all clicks, not link clicks, as in
  Signal's `paidClicks`.

### New catalog metrics

Every rate is a ratio of sums over the range, never an average of daily rates. Each input reads
only its source's rows, so a day its source didn't report is no data, and a day it reported with
none is 0.

**Site analytics (GA4, `wh.web_sessions_daily`; splits by `web.*`)**

| Key                   | Label                | Definition                                        | Unit, direction |
| --------------------- | -------------------- | ------------------------------------------------- | --------------- |
| `engaged_sessions`    | Engaged sessions     | sum(`engaged_sessions`)                           | count, up       |
| `web_engagement_rate` | Site engagement rate | `engaged_sessions` / `sessions` × 100             | percent, up     |
| `key_events`          | Key events           | sum(`key_events`): every key event, of every name | count, up       |
| `web_total_revenue`   | Site revenue (GA4)   | sum(`total_revenue`), in the property's currency  | currency, up    |

- `web_engagement_rate` is not `engagement_rate`, which is social engagements over reach (ADR
  0022). The `web_` prefix keeps the two apart wherever they're listed.
- `key_events` is every key event, so it isn't `leads`, which counts only the brand's chosen ones
  (ADR 0013). Both stay.
- `web_total_revenue` is GA4's `totalRevenue` (purchases, subscriptions and ad revenue). It never
  adds into `revenue`: Shopify is the ground truth for sales. GA4's purchase revenue, purchases,
  add-to-carts and checkouts aren't landed yet; when they are, they're their own `web_` metrics.

**Organic search (Search Console; splits by `search.*`)**

| Key                           | Label                   | Definition                                           | Unit, direction |
| ----------------------------- | ----------------------- | ---------------------------------------------------- | --------------- |
| `search_position_impressions` | (internal)              | sum(`position_impressions`)                          | count, neutral  |
| `search_average_position`     | Average search position | `search_position_impressions` / `search_impressions` | ratio, down     |

- Search Console reports each row's average position; the warehouse stores position ×
  impressions, so the mean over days, devices or queries is a ratio of sums, as Search Console
  itself weights it. Lower is better: position 1 is the top.
- `search_position_impressions` is an intermediate. It's in the catalog because a rate's parts
  must be, and carries a new catalog flag, `internal: true`: the API answers it, but metric
  pickers, the MCP server's metric list and the assistant never offer it.

**Ad platforms (splits by `platform`, `campaign_name` and custom dimensions)**

| Key                      | Label                  | Definition                                                                             | Unit, direction |
| ------------------------ | ---------------------- | -------------------------------------------------------------------------------------- | --------------- |
| `ad_conversions`         | Ad conversions         | Google Ads' `conversions` (primary actions), plus Meta's and TikTok's purchase actions | count, up       |
| `ad_conversion_value`    | Ad conversion value    | Google Ads' `conversions_value`, plus the value of those Meta and TikTok actions       | currency, up    |
| `cost_per_ad_conversion` | Cost per ad conversion | `spend` / `ad_conversions`, paired by platform                                         | currency, down  |
| `ad_conversion_rate`     | Ad conversion rate     | `ad_conversions` / `clicks` × 100, paired by platform                                  | percent, up     |
| `ad_roas`                | Ad conversion ROAS     | `ad_conversion_value` / `spend`, paired by platform                                    | ratio, up       |
| `ad_leads`               | Ad leads               | Each platform's lead form action (below)                                               | count, up       |
| `cost_per_ad_lead`       | Cost per ad lead       | `spend` / `ad_leads`, paired by platform                                               | currency, down  |
| `link_clicks`            | Link clicks            | Meta's `link_click` action                                                             | count, up       |
| `post_engagements`       | Post engagements       | Meta's `post_engagement` action                                                        | count, up       |
| `appointments`           | Appointments scheduled | Meta's `schedule_total` action                                                         | count, up       |

- **Ad conversions.** Meta's and TikTok's purchases are the actions Backcast classifies as
  `PURCHASE` (Meta's `omni_purchase`, its deduplicated total across web, app and offline, and
  TikTok's `complete_payment`), so nothing is counted twice. That's where Backcast differs from
  Signal, which reads Meta's `purchase`; the two agree for a brand that sells only on its website.
  LinkedIn and Choozle have no headline conversions and stay out, as in Signal. GA4's key events
  stay out, as in Signal: an ad-driven purchase would count twice.
- **Not attributed revenue.** These need no setup, and are the platforms' own headline numbers.
  `orders`, `revenue` and `roas` with the `attributed` scope stay the brand's chosen purchase
  actions (ADR 0016), which can differ: a brand whose Google primary actions include a lead form
  sees it in `ad_conversions` and not in attributed orders.
- **Ad leads.** Meta's `lead` action, as in Signal, and LinkedIn's Lead Gen Form leads
  (`one_click_leads`): the actions Backcast classifies as `SUBMIT_LEAD_FORM` on those platforms.
  Google Ads' lead actions are the brand's choice, as Signal leaves them to each brand: its
  per-action conversions include secondary actions, so a rule by category alone could count one
  lead twice. Until a brand picks its Google lead actions (on the Conversions page, beside its
  purchase actions, which needs a migration), Google contributes no ad leads, and the docs say
  so. `ad_leads` is not `leads` (the brand's chosen GA4 key events, ADR 0013): a lead from an ad is
  in both, so the two are never summed.
- **Overlap.** Each platform credits itself, so a row that adds up more than one platform's
  `ad_conversions`, `ad_conversion_value` or `ad_leads` warns `attribution_overlap`, as attributed
  orders do (ADR 0009). LinkedIn's Lead Gen Form leads are fills on LinkedIn itself, which no other
  platform can claim, so they overlap with nothing.
- **Meta's actions** read the conversion re-cut by action id, and only Meta's connections. They're
  totals read from a re-cut, which ADR 0002 otherwise keeps for a dimension only the re-cut has:
  as for conversions (ADR 0009), the action rows are the only place Meta reports these counts, and
  each action id is one row per campaign and day, so nothing is counted twice. Appointments and
  leads stay apart, as in Signal.
- **No data versus 0.** Every input read from the re-cut (`ad_conversions` and `ad_conversion_value`
  for Meta and TikTok, `ad_leads` for Meta and LinkedIn, and Meta's three actions) also reads its
  platforms' campaign facts, counted as 0, as attributed purchases do (ADR 0016). A day such an
  account reported campaign totals and none of the action is 0; a day it reported nothing is no
  data.
- `post_engagements` is not `paid_engagements` (ADR 0023, the platforms' own totals on the
  campaign facts: LinkedIn's). Meta's `post_engagement` counts reactions, comments, shares, clicks
  and video plays, a different act; keeping it apart keeps cost per paid engagement paired on one
  table.

**Email (Klaviyo, `email` channel; campaigns and flows add up)**

| Key                      | Label                  | Definition                                 | Unit, direction |
| ------------------------ | ---------------------- | ------------------------------------------ | --------------- |
| `email_recipients`       | Email recipients       | sum(`recipients`)                          | count, up       |
| `email_bounces`          | Email bounces          | sum(`bounced`)                             | count, down     |
| `email_bounce_rate`      | Email bounce rate      | `email_bounces` / `email_recipients` × 100 | percent, down   |
| `email_conversions`      | Email conversions      | sum(`conversions`)                         | count, up       |
| `email_conversion_value` | Email conversion value | sum(`conversion_value`)                    | currency, up    |

- Klaviyo counts conversions of one metric per account, the one it names (`conversion_metric_id`,
  usually Placed Order), so each account's conversions are one type. `email_conversion_value`
  never adds into `revenue`: Klaviyo credits itself, as an ad platform does.

**Conversions by type.** AGENTS.md and ADR 0009 filter conversions by type. Three new inputs are
each a platform's own headline total, a deliberate exception that matches what the platform shows
and what Signal reports: `key_events` (every key event, GA4's own total, as Signal's
`conversions__GA4`), Google's part of `ad_conversions` (the account's primary actions, as Google
Ads counts its Conversions column) and `email_conversions` (each account's one conversion metric,
which can differ between accounts, or change in one). Their docs say so. A brand that
needs one type reads `leads` (chosen key events, ADR 0013) or attributed `orders` (chosen purchase
actions, ADR 0016).

### The API

Every change is additive to `/v1`: new `group_by` and filter values, new metric keys and one
internal one. A request that worked before answers the same. A metric gets one `not_by_dimension`
warning for each of its inputs that can't split, naming the first of the query's dimensions that
input lacks. The warning keeps its shape; its description now covers every dimension, not only
campaign ones.

## Consequences

- Reports can show sessions by channel, a Search Console queries table, site engagement rate, key
  events, average position, ad conversions and CPA, Meta link clicks, leads and appointments, and
  email recipients, bounces and conversions, without any connector change or new pull.
- Every new query path reads `wh` inside `withWorkspace`, so RLS keeps it to one workspace, and
  each gets a tenant isolation test.
- A dimension's sources are declared once, on the bindings, so a metric that can't split by it
  says so instead of answering a total or a 0.
- Picking Google lead actions needs a migration and a second list on the Conversions page.
- The catalog grows by 21 metrics. Pickers group them by source so the list stays usable.
- Changing the query API's dimensions and the metric catalog is a shared contract change, made here
  and nowhere else.

## Open questions

- Should `ad_conversions` also count LinkedIn's and Choozle's conversions? Signal leaves them out;
  this ADR follows it.
- The order of the stacked implementation: breakdowns first, then the GA4, Search Console and
  Klaviyo metrics, then the ad metrics and platform pairing, then the builder, then Google lead
  actions (with a migration number from the maintainer).

## Amended at build: Google lead actions under the Leads half (2026-12-19)

The Conversions page groups what a brand counts by its halves. The **Google Ads leads** card and
each Google row's **Count as a lead** box sit in the **Leads** half, so they show only for a brand
with leads (`lead_generation` or `both`); a store's saved choice is kept, unread by the page until
leads are added back.
