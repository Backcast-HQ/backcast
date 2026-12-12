# @backcast/semantic

## 0.13.0

### Minor Changes

- 19a46a5: A field's rule can match when any of its conditions is true, not only all of them, and can hold a group of conditions that combines its own way, such as "platform is Google Ads, and the name contains brand or search". Rules saved before keep matching as they did.
- 39043f7: Queries can group and filter by `geo.country` and `geo.region` (ADR 0031): GA4 metrics (all but leads) read from GA4's place re-cut, and Shopify orders, sales and AOV by each order's country and state or province. Other metrics answer null with `not_by_dimension`. Reports show a country by its name, and the report builder offers both as breakdowns.
- 69bef0d: The metric catalog gains the ad platforms' own numbers, with no setup (ADR 0032): **Ad conversions** and **Ad conversion value** (Google Ads' conversions plus Meta's and TikTok's purchases), **Cost per ad conversion**, **Ad conversion rate** and **Ad conversion ROAS**, **Ad leads** (Meta's and LinkedIn's lead form actions) and **Cost per ad lead**, and Meta's **Link clicks**, **Post engagements** and **Appointments scheduled**. A binding can name the `providers` it reads, and a rate paired on such an input reads only those platforms' spend and clicks. A breakdown group takes 0 on a reported day only from connections whose rows it holds, so a campaign on a platform that doesn't report a metric has no data for it, not 0. Ad conversions, their value and ad leads that add up more than one platform's claims in a row warn `attribution_overlap` (LinkedIn's own form fills never overlap). A breakdown or filter by campaign or custom dimension takes 0 on a day only from the accounts whose campaigns it holds, for every metric: a campaign on an account that didn't report a day has no data for it, not 0, and a campaign filter nothing matched in range is no data, where it was 0. A table read only on some platforms waits only for their streams.
- bf88b41: Queries can group and filter by a source's own breakdowns (ADR 0032): `web.channel_group`, `web.source` and `web.medium` (GA4's session channel group, source and medium) and `search.query` and `search.device` (Search Console's query and device). A binding declares the columns it has for each, and may name a re-cut it reads only for one: Search Console's query table, with its folded tail left out. A metric whose source lacks the dimension answers null with `not_by_dimension`, never 0. `BUILT_IN_DIMENSIONS` gains the five keys, and `ColumnDimension` names them. A breakdown by one of them that would answer more than `MAX_QUERY_ROWS` (100,000) rows, periods times groups, is refused; campaign and custom breakdowns are unchanged. The MCP server's tool descriptions list the new dimensions.
- 796d129: A brand chooses which Google Ads conversion actions count as its **Ad leads**, on its **Conversions** page beside its purchase actions (ADR 0032). The choice is kept in `brand_lead_actions` (migration 0062, a sibling of `brand_purchase_actions`), and **Ad leads** and **Cost per ad lead** add Google's chosen actions to Meta's and LinkedIn's lead forms, with Google's spend. Until a brand chooses, Google adds no ad leads.
- d0187bf: The metric catalog gains GA4's **Engaged sessions**, **Site engagement rate**, **Key events** and **Site revenue (GA4)**, Search Console's **Average search position** (impression-weighted, lower is better), and Klaviyo's **Email recipients**, **Email bounces**, **Email bounce rate**, **Email conversions** and **Email conversion value**, all read from columns already landed (ADR 0032). `search_position_impressions` is an internal intermediate: the API answers it, but `LISTED_METRICS`, which the report builder, targets and the MCP server's metric list now read, leaves it out.
- a0f085a: A platform's day counts as the brand's day of the same date, with no warning on every chart (ADR 0028). The query API no longer returns `time_zone_mismatch`. Instead, the connections list says under a connection when its days are counted in another zone than the brand's, and the account picker marks those accounts at connect time, and a GA4 connection's row says how to change the property's zone. A new docs page, Time zones, explains which sources are exact (Shopify, HubSpot) and why ad and analytics platforms' days can't be moved.

### Patch Changes

- Updated dependencies [20f7b3a]
- Updated dependencies [92cc6e7]
- Updated dependencies [3b9cc7c]
- Updated dependencies [19a46a5]
- Updated dependencies [39043f7]
- Updated dependencies [08229ec]
- Updated dependencies [a5d3994]
- Updated dependencies [bf88b41]
- Updated dependencies [796d129]
- Updated dependencies [5e0337c]
- Updated dependencies [3b04155]
- Updated dependencies [d57c9a2]
- Updated dependencies [a0f085a]
- Updated dependencies [8e5fac0]
- Updated dependencies [3c65b75]
- Updated dependencies [3b44f04]
- Updated dependencies [65aaf1a]
  - @backcast/db@0.13.0
  - @backcast/core@0.13.0
  - @backcast/warehouse@0.13.0

## 0.12.0

### Minor Changes

- 7c4c407: A HubSpot connector (ADR 0022), connected with a HubSpot service key or a private app's access token. It reads new contacts per day by lifecycle stage and original source, as counts with no contact data; and deals as records, replaced whole when they change and removed when HubSpot archives them. Marketing emails aren't loaded yet (#104). A HubSpot connection counts the brand's reporting days. New catalog metrics: `crm_contacts`, `deals_created`, `pipeline_created`, `deals_won`, `deals_lost`, `deals_closed`, `won_revenue`, `won_deals_with_amount`, `deal_win_rate` and `average_deal_size`. Migration 0042 adds `wh.crm_contact_daily`, `wh.crm_deals` and `wh.crm_pipelines`, and the `hubspot` platform app kind. A group-restated warehouse mapping can now upsert names into a dimension table, as window mappings do. See "HubSpot" in the connector docs.

### Patch Changes

- Updated dependencies [b325694]
- Updated dependencies [98bb177]
- Updated dependencies [7c4c407]
- Updated dependencies [282735f]
  - @backcast/db@0.12.0
  - @backcast/warehouse@0.12.0
  - @backcast/core@0.12.0

## 0.11.0

### Minor Changes

- 2211eb7: Add the Choozle connector: daily programmatic campaign spend, impressions and clicks per account,
  summed exactly from Choozle's ad groups and loaded into the same ad tables as the other ad
  platforms, with conversions per pixel, post-click and post-view. Connect by pasting an API
  profile's email and secret key, then pick its accounts. Every Choozle campaign becomes an effort
  after its sync, on the Other channel for now.
- 2723f17: A query over whole calendar months compares with whole calendar months: `previous_period` with the same number of months just before (October against September, not August 31 to September 30), and `previous_year` with the same months a year earlier. Other ranges still compare by days.

  Upgrade: none. Saved comparisons of whole months now show the calendar month before.

- 418395b: Add the LinkedIn Ads connector: daily campaign spend, impressions and clicks per ad account, loaded
  into the same ad tables as Google Ads, Meta and TikTok, with website conversions and Lead Gen Form
  leads by type. Workspaces can add LinkedIn apps under Apps and connect ad accounts by signing in
  with LinkedIn or pasting a refresh token, then pick them from the account picker. Every LinkedIn
  campaign becomes an effort after its sync.
- 6dbf5c3: Add paid ad engagement (ADR 0023): video views, likes, comments, shares, follows and the
  platform's engagement total on each ad campaign day, from TikTok and LinkedIn, with cost per video
  view, cost per paid engagement and paid engagement rate. Each rate counts spend and impressions
  only on the rows that report its count. The upgrade fills history already synced from raw, with no
  new reads from the platforms.
- 0605047: Say when data retention removed the data (ADR 0025). With `BACKCAST_WH_RETENTION_MONTHS` set, a query whose range starts before the first day kept carries an additive `data_retention` warning (`months`, `removed_before`) in the API, MCP and the AI. Dashboards, reports, the report builder's tables and charts say "Removed by the data retention setting (N months)" instead of "No data" for a period entirely past the limit, with a note when a range reaches back past it. A target whose period is entirely past the limit says the same, and one partly past isn't judged, saying which days were removed (`data_retention` in MCP's `target_pacing`, with `retention_months` and `removed_before`).

### Patch Changes

- Updated dependencies [854c3b5]
- Updated dependencies [aedee74]
- Updated dependencies [aa44345]
- Updated dependencies [0e198e6]
- Updated dependencies [2211eb7]
- Updated dependencies [f8d9417]
- Updated dependencies [6e6ed69]
- Updated dependencies [418395b]
- Updated dependencies [6dbf5c3]
- Updated dependencies [03a030b]
- Updated dependencies [b861f6e]
- Updated dependencies [2cf30b2]
- Updated dependencies [67a5f7f]
- Updated dependencies [254e896]
- Updated dependencies [d646386]
- Updated dependencies [0605047]
- Updated dependencies [bbdd92e]
- Updated dependencies [4317a6d]
- Updated dependencies [1f3b1e1]
- Updated dependencies [3109495]
- Updated dependencies [349b9f0]
  - @backcast/db@0.11.0
  - @backcast/core@0.11.0
  - @backcast/warehouse@0.11.0

## 0.10.0

### Minor Changes

- 95b4a4f: A Google Merchant Center connector (ADR 0022). It reads free listing and Shopping performance from the Merchant API, by day, marketing method and customer country, and per product with each product's catalogue attributes. New catalog metrics read free listings only, so they never double Google Ads' Shopping clicks: `listing_impressions`, `listing_clicks`, `listing_conversions`, `listing_conversion_value`, `listing_ctr` and `listing_conversion_rate`. Connect it by signing in through a Google client, or by pasting one. An advanced account lists its sub-accounts in its place. When the Google client's Cloud project isn't registered with the Merchant API yet, Backcast says so instead of asking you to sign in again. Migration 0041 adds `wh.merchant_products`, `wh.merchant_performance_daily` and `wh.merchant_product_daily`. See "Google Merchant Center" in the connector docs.
- eb9a340: The query API groups and filters by two built-in breakdowns every brand has, `platform` and
  `campaign_name`, beside custom dimensions, and `filter` also takes a list of up to five filters on
  different dimensions, all of which must match (ADR 0019). Both are additive: a request that worked
  before means the same.
- c15f87f: Add the TikTok Ads connector: daily campaign spend, impressions, clicks and conversions per
  advertiser, loaded into the same ad tables as Google Ads and Meta. Workspaces can add TikTok apps
  under Apps and connect advertisers by signing in with TikTok or pasting a token, then pick them
  from the account picker. Every TikTok campaign becomes an effort after its sync, and TikTok's
  website purchases can be chosen as the brand's purchases.

### Patch Changes

- 0fb38fc: An MCP server at `/mcp` (ADR 0021). Claude and other MCP clients can read a workspace's brands, metric catalog, custom metrics, custom dimensions, metrics (the same answers as `POST /v1/query`), target pacing, engagements, efforts and sync status, using an existing API key as a Bearer token. Keys keep their scope: a key for one brand reads only that brand, and internal targets reach only keys made to see them. Every tool only reads, keeps working in a read-only workspace, and marks the text in its results as data. The tools' inputs and outputs are Zod schemas in `@backcast/core`. See "Connect Claude and other MCP clients" in the docs.
- Updated dependencies [0fb38fc]
- Updated dependencies [95b4a4f]
- Updated dependencies [a466234]
- Updated dependencies [eb9a340]
- Updated dependencies [24ac8c3]
- Updated dependencies [2991a2e]
- Updated dependencies [5d6f9b8]
- Updated dependencies [6cc9317]
- Updated dependencies [a5deccd]
- Updated dependencies [c15f87f]
  - @backcast/core@0.10.0
  - @backcast/db@0.10.0
  - @backcast/warehouse@0.10.0

## 0.9.0

### Minor Changes

- 3885862: Show which sheets and CSV files feed each custom metric, and warn when one is summed across more than one. A sheet or CSV connection's card lists the custom metrics it **Feeds** and which other connections each is summed with. The query API adds `meta.custom_metrics` (each custom metric asked for, with the connections in reports that feed it) and a `custom_metric_mixed_sources` warning when a custom metric adds up rows from more than one connection, since custom metrics have no unit yet and the sheets' currencies or units may differ.

### Patch Changes

- Updated dependencies [3885862]
- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/core@0.9.0
  - @backcast/db@0.9.0
  - @backcast/warehouse@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [85964db]
- Updated dependencies [f465b38]
  - @backcast/warehouse@0.8.0
  - @backcast/core@0.8.0
  - @backcast/db@0.8.0

## 0.7.0

### Minor Changes

- c074482: A connected sheet's number columns load into the warehouse as custom metrics (`custom.<header>`), which the query API reads (ADR 0015, migration 0032).

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0
  - @backcast/warehouse@0.7.0
  - @backcast/core@0.7.0

## 0.6.0

### Minor Changes

- 17da177: Each brand has a **Conversions** tab: for a month, every Google Ads and Meta conversion action with its category, count, share and value, a check that Google's actions add up to its own conversions total, and Meta's overlapping types listed apart so nothing is counted twice.
- 0b7f4bf: `POST /v1/query` takes `group_by` and `filter` to split or filter by one of the brand's custom fields (ADR 0014). Grouped rows carry `dimensions`. Spend, impressions, clicks and the rates built from them split by campaign, with each rate a ratio of sums within its group; any other metric answers null with a `not_by_dimension` warning. With `compare`, both sides list the same groups in the same order.
- 7e6e3e7: Owners and admins choose which conversion actions count as a brand's purchases, on its **Conversions** tab. Attributed orders, revenue, ROAS and cost per order then count only those actions everywhere they're read: reports, targets and the API. The page warns when the choice would count the same purchases twice, for example Meta's pixel purchases beside its deduplicated total, a custom conversion beside the event it's built on, or two Google Ads purchase actions on one account. A query that adds up attributed purchases from more than one ad platform carries a new `attribution_overlap` warning.

### Patch Changes

- Updated dependencies [3ef0344]
- Updated dependencies [7db4851]
- Updated dependencies [0b7f4bf]
- Updated dependencies [ab222c2]
- Updated dependencies [15213da]
- Updated dependencies [409ee1d]
- Updated dependencies [4927ea3]
- Updated dependencies [7e6e3e7]
- Updated dependencies [6a350a1]
- Updated dependencies [0688124]
- Updated dependencies [3d3d8c1]
- Updated dependencies [1cc8b53]
  - @backcast/db@0.6.0
  - @backcast/core@0.6.0
  - @backcast/warehouse@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [25934c4]
- Updated dependencies [217cfd1]
- Updated dependencies [e37e448]
- Updated dependencies [e4d8bac]
- Updated dependencies [aa1bdc0]
  - @backcast/db@0.5.0
  - @backcast/warehouse@0.5.0
  - @backcast/core@0.5.0

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- bd9baba: Report Shopify revenue as net or gross. A new `revenue_basis` (`net` by default, or `gross` for Shopify's gross sales, before discounts and returns) applies to whole-store revenue and every rate built on it, such as AOV and ROAS. New catalog inputs `gross_sales`, `discounts` and `returns` are signed as Shopify reports them, so gross + discounts + returns = net.
- 16394ba: Each brand chooses which Google Analytics key events count as its leads, on its Settings page: tick the ones its GA4 reported in the last 90 days, or type names it hasn't reported yet. Leads, and cost per lead, are then the sum of those key events everywhere (ADR 0013, amending 0009). With none chosen, leads still has no source and says so. Migration 0019 adds `brands.lead_events`; `listKeyEvents` lists the key events a brand's GA4 reported.
- bd9baba: Metric direction is now `up`, `down` or `neutral` (it was `gte` or `lte`), and spend is neutral: whether more spend is good depends on the brand. Overview tiles show a neutral metric's change as "up" or "down", without calling it better or worse. The catalog's direction is a default; views, reports and targets will be able to choose their own.
- bd9baba: Bind whole-store revenue to Shopify net sales: product sale lines, after discounts and before tax, with returns and cancellations netted on the day they happen. Revenue, AOV, ROAS and every rate built on whole-store revenue now have a source.
- bd9baba: `POST /v1/query` takes `targets: true` and returns the targets set for the asked metrics on the brand's engagements and efforts that run during the asked days, with every value in force then. What an API key may see is fixed when it's made: shared targets only by default, so its answers never carry internal ones; a key made for internal use also gets internal targets (ADR 0011).

### Patch Changes

- Updated dependencies [31fe64a]
- Updated dependencies [cca33f5]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [31fe64a]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [16394ba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
  - @backcast/core@0.4.0
  - @backcast/db@0.4.0
  - @backcast/warehouse@0.4.0

## 0.3.0

### Minor Changes

- e50eb96: Queries now stop where the syncs feeding them have synced through: `complete_through` is the earlier of yesterday in the client's zone and the oldest `sync_state.complete_through` among the enabled, in-report streams that land the tables the query reads. Each stream that holds a query back is a new `sync_behind` warning.
- f24f2d8: Add the query API's request and response schemas (`QueryRequest`, `QueryResponse`) in `@backcast/core`, and `runQuery` in `@backcast/semantic`, which answers a request in that shape. Values are decimal strings. `compare` adds `compare_rows` that line up with `rows`, period for period and day for day: each period moved back by the days reported, or to the same dates a year earlier. Their warnings come separately, in `compare_warnings`. The `/v1/query` route that serves it comes next.
- fa78e63: Read catalog metrics for one client from the warehouse (ADR 0009): `queryMetrics` sums the client's connections in reports, converts amounts to the client's currency on each day's rate (direct, inverse or across a shared base), and aggregates by day, Monday week, month or total through the last finished day in the client's time zone, with rates as ratios of sums. A day the source reported with nothing matching is 0; a day with no rows is null. Inputs without a binding yet (leads, attributed conversions, whole-store revenue) answer null with a warning, as do missing FX rates, and accounts in another time zone are flagged.

### Patch Changes

- 61adaa6: Serve `POST /v1/query`, authenticated by an API key. A client-scoped key can only name its own client. Every error comes back as an `ApiError` (new in `@backcast/core`) with a stable code: 400, 401, 403, 404, 413, 415 or 500. `QueryError` now says when a client wasn't found. See `docs/api.md`.
- 6910cac: The `unbound_metric` warnings now say which binding isn't built yet, instead of pointing at open questions in ADR 0009 that its acceptance settled.
- Updated dependencies [d44e9bd]
- Updated dependencies [ec9611e]
- Updated dependencies [f87924a]
- Updated dependencies [61adaa6]
- Updated dependencies [da28ae6]
- Updated dependencies [d1b1129]
- Updated dependencies [4876984]
- Updated dependencies [fa4a754]
- Updated dependencies [e50eb96]
- Updated dependencies [61adaa6]
- Updated dependencies [f24f2d8]
- Updated dependencies [37f18af]
- Updated dependencies [e43460f]
- Updated dependencies [f6ce5f9]
- Updated dependencies [b971654]
  - @backcast/db@0.3.0
  - @backcast/warehouse@0.3.0
  - @backcast/core@0.3.0

## 0.2.0

No changes in this release.

## 0.1.0

### Minor Changes

- 657579f: Add the metric catalog and exact, ratio-of-sums aggregation over daily values.
