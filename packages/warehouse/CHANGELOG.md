# @backcast/warehouse

## 0.13.0

### Minor Changes

- 8e5fac0: Backcast now lands where sessions, orders and sales happened, at state or province level, never finer (ADR 0031). GA4 adds a `geo_daily` stream (sessions by country, region and channel group) into the new `wh.web_geo_daily` re-cut, and Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on its order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place. The demo brand's sessions and orders are spread across every US state and a few places abroad.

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
- Updated dependencies [74b724a]
- Updated dependencies [3b44f04]
- Updated dependencies [65aaf1a]
  - @backcast/db@0.13.0
  - @backcast/connectors-sdk@0.13.0
  - @backcast/core@0.13.0

## 0.12.0

### Minor Changes

- 7c4c407: A HubSpot connector (ADR 0022), connected with a HubSpot service key or a private app's access token. It reads new contacts per day by lifecycle stage and original source, as counts with no contact data; and deals as records, replaced whole when they change and removed when HubSpot archives them. Marketing emails aren't loaded yet (#104). A HubSpot connection counts the brand's reporting days. New catalog metrics: `crm_contacts`, `deals_created`, `pipeline_created`, `deals_won`, `deals_lost`, `deals_closed`, `won_revenue`, `won_deals_with_amount`, `deal_win_rate` and `average_deal_size`. Migration 0042 adds `wh.crm_contact_daily`, `wh.crm_deals` and `wh.crm_pipelines`, and the `hubspot` platform app kind. A group-restated warehouse mapping can now upsert names into a dimension table, as window mappings do. See "HubSpot" in the connector docs.

### Patch Changes

- 98bb177: Data retention (ADR 0025) keeps HubSpot deals whole. The daily job never drops `wh.crm_deals` partitions, and deal loads take no floor, so a deal created before the limit and won later still counts, and no win leaves a month that is still kept. HubSpot deal rows in raw are now dated by the deal's last change, with its creation instant beside them, so raw's limit never drops a deal that is still changing.
- Updated dependencies [b325694]
- Updated dependencies [98bb177]
- Updated dependencies [7c4c407]
- Updated dependencies [282735f]
  - @backcast/db@0.12.0
  - @backcast/connectors-sdk@0.12.0
  - @backcast/core@0.12.0

## 0.11.0

### Minor Changes

- 2211eb7: Add the Choozle connector: daily programmatic campaign spend, impressions and clicks per account,
  summed exactly from Choozle's ad groups and loaded into the same ad tables as the other ad
  platforms, with conversions per pixel, post-click and post-view. Connect by pasting an API
  profile's email and secret key, then pick its accounts. Every Choozle campaign becomes an effort
  after its sync, on the Other channel for now.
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
- 349b9f0: Optional warehouse data retention (ADR 0025). `BACKCAST_RAW_RETENTION_MONTHS` and `BACKCAST_WH_RETENTION_MONTHS` keep the current month and the months before it, 13 or more; unset keeps everything, as before. Once a day the worker drops whole monthly partitions past each limit, through a narrow function only the system role may run (migration 0043), logging each one, and syncs hold a shared lock so it never drops a month being written. Loads never write a month past the limit, and never clear a report month raw can no longer refill. `backcast retention --dry-run` lists what would be dropped and drops nothing. The web app and worker refuse a value under 13 months and warn when report data keeps fewer than 25.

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
  - @backcast/connectors-sdk@0.11.0

## 0.10.0

### Minor Changes

- 95b4a4f: A Google Merchant Center connector (ADR 0022). It reads free listing and Shopping performance from the Merchant API, by day, marketing method and customer country, and per product with each product's catalogue attributes. New catalog metrics read free listings only, so they never double Google Ads' Shopping clicks: `listing_impressions`, `listing_clicks`, `listing_conversions`, `listing_conversion_value`, `listing_ctr` and `listing_conversion_rate`. Connect it by signing in through a Google client, or by pasting one. An advanced account lists its sub-accounts in its place. When the Google client's Cloud project isn't registered with the Merchant API yet, Backcast says so instead of asking you to sign in again. Migration 0041 adds `wh.merchant_products`, `wh.merchant_performance_daily` and `wh.merchant_product_daily`. See "Google Merchant Center" in the connector docs.
- c15f87f: Add the TikTok Ads connector: daily campaign spend, impressions, clicks and conversions per
  advertiser, loaded into the same ad tables as Google Ads and Meta. Workspaces can add TikTok apps
  under Apps and connect advertisers by signing in with TikTok or pasting a token, then pick them
  from the account picker. Every TikTok campaign becomes an effort after its sync, and TikTok's
  website purchases can be chosen as the brand's purchases.

### Patch Changes

- Updated dependencies [95b4a4f]
- Updated dependencies [2991a2e]
- Updated dependencies [5d6f9b8]
- Updated dependencies [6cc9317]
- Updated dependencies [a5deccd]
- Updated dependencies [c15f87f]
  - @backcast/db@0.10.0
  - @backcast/connectors-sdk@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/db@0.9.0
  - @backcast/connectors-sdk@0.9.0

## 0.8.0

### Minor Changes

- 85964db: Connect a CSV file by its link, public or behind an Authorization header, through the same wizard as Google Sheets: read its columns, map them, and its number columns load into the warehouse as custom metrics.

### Patch Changes

- @backcast/db@0.8.0
  - @backcast/connectors-sdk@0.8.0

## 0.7.0

### Minor Changes

- c074482: A connected sheet's number columns load into the warehouse as custom metrics (`custom.<header>`), which the query API reads (ADR 0015, migration 0032).

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0
  - @backcast/connectors-sdk@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [3ef0344]
- Updated dependencies [7db4851]
- Updated dependencies [ab222c2]
- Updated dependencies [409ee1d]
- Updated dependencies [4927ea3]
- Updated dependencies [7e6e3e7]
- Updated dependencies [6a350a1]
- Updated dependencies [0688124]
- Updated dependencies [1cc8b53]
  - @backcast/db@0.6.0
  - @backcast/connectors-sdk@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [25934c4]
- Updated dependencies [217cfd1]
- Updated dependencies [e37e448]
- Updated dependencies [e4d8bac]
- Updated dependencies [aa1bdc0]
  - @backcast/db@0.5.0
  - @backcast/connectors-sdk@0.5.0

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

### Patch Changes

- Updated dependencies [31fe64a]
- Updated dependencies [cca33f5]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [31fe64a]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [16394ba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
  - @backcast/db@0.4.0
  - @backcast/connectors-sdk@0.4.0

## 0.3.0

### Minor Changes

- da28ae6: Daily FX reference rates: the worker fetches the ECB's euro rates after they're published (and at start if they're behind) and writes one row per currency per calendar day to `wh.fx_rates`, carrying the last rate over weekends and holidays for up to a week. The first run fills history from 2015. The request carries nothing about the deployment. Set `BACKCAST_FX=off` for a server without internet access or one that loads its own rates. Needs `DATABASE_SYSTEM_URL`, which compose and the quick start already pass.

### Patch Changes

- Updated dependencies [d44e9bd]
- Updated dependencies [ec9611e]
- Updated dependencies [f87924a]
- Updated dependencies [61adaa6]
- Updated dependencies [da28ae6]
- Updated dependencies [d1b1129]
- Updated dependencies [4876984]
- Updated dependencies [37f18af]
- Updated dependencies [e43460f]
- Updated dependencies [f6ce5f9]
- Updated dependencies [b971654]
  - @backcast/db@0.3.0
  - @backcast/connectors-sdk@0.3.0

## 0.2.0

### Minor Changes

- 471d7fa: Add the Google Ads and Meta mappings into `wh` (campaign facts, conversion actions and their names), let a window mapping upsert names into a dimension table, and reshape the demo's ad streams to the streams those mappings read.
- e509e34: Add the Klaviyo mappings into `wh` (campaign and flow sends by channel, with their names), and reshape the demo's email streams to the streams those mappings read.
- bcc67d0: Add the Shopify mappings into `wh` (sale lines and orders, restated by order and dated in the client's reporting zone) with a registry of group loaders, and reshape the demo's Shopify data into orders and sale lines, returns included.
- 9b30b08: Add the group load for wh tables restated by group (Shopify): `defineWhGroupMapping` and `loadWhGroups` rebuild whole orders from raw on every day they touch, with report dates in the client's reporting zone.
- 260fdc5: Add the warehouse's raw destination: connector syncs land in `raw.records` by delete-and-insert, by date window or by group, with partitions created first and rows the warehouse refuses reported as contract violations. `@backcast/db/testing` exposes the migrated test database helper to other packages.
- 67de72a: Add the wh load: per-stream mappings declared with `defineWhMapping`, and `loadWh`, which rebuilds one connection's window of a wh fact table from raw by delete-and-insert, failing loudly when raw rows no longer match their mapping.
- 479f9e4: Add the GA4 and Search Console mappings into `wh` (sessions by channel, key events by name, search by device and by capped query) and an exact `multiplyDecimal`, and reshape the demo's web and search streams to the streams those mappings read.

### Patch Changes

- Updated dependencies [fb43ca4]
- Updated dependencies [72b5934]
- Updated dependencies [21b5eb9]
- Updated dependencies [3d5b631]
- Updated dependencies [17f2f1b]
- Updated dependencies [103cb2d]
- Updated dependencies [b15c921]
- Updated dependencies [260fdc5]
  - @backcast/db@0.2.0
  - @backcast/connectors-sdk@0.2.0

## 0.1.0

No changes in this release.
