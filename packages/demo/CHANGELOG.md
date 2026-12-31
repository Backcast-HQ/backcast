# @backcast/demo

## 0.24.0

### Patch Changes

- Updated dependencies [2402471]
- Updated dependencies [9834cbf]
  - @backcast/db@0.24.0
  - @backcast/goals@0.24.0
  - @backcast/semantic@0.24.0
  - @backcast/warehouse@0.24.0
  - @backcast/connectors-sdk@0.24.0
  - @backcast/core@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [ee707be]
- Updated dependencies [4a5b411]
- Updated dependencies [2d78388]
- Updated dependencies [0c65fc2]
- Updated dependencies [ae6da7b]
- Updated dependencies [1e9b91a]
- Updated dependencies [b3e8880]
- Updated dependencies [5b3e8b9]
- Updated dependencies [d12d462]
- Updated dependencies [57cb494]
- Updated dependencies [5e1ab64]
- Updated dependencies [796f1cf]
- Updated dependencies [0dcaaf1]
- Updated dependencies [eeb4712]
- Updated dependencies [27aa587]
- Updated dependencies [bee1252]
- Updated dependencies [e2dad9c]
- Updated dependencies [98c3da3]
- Updated dependencies [e375ad7]
- Updated dependencies [085fdbf]
- Updated dependencies [e3bccf7]
- Updated dependencies [4d4300f]
- Updated dependencies [8bb504e]
- Updated dependencies [0105835]
- Updated dependencies [349da19]
- Updated dependencies [af6e5b1]
- Updated dependencies [42d014f]
- Updated dependencies [f9ccffb]
- Updated dependencies [26ae5ec]
- Updated dependencies [25c5278]
- Updated dependencies [cad34a6]
  - @backcast/db@0.23.0
  - @backcast/semantic@0.23.0
  - @backcast/core@0.23.0
  - @backcast/connectors-sdk@0.23.0
  - @backcast/goals@0.23.0
  - @backcast/warehouse@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
- Updated dependencies [032f73d]
- Updated dependencies [b6deed7]
- Updated dependencies [1233dfb]
- Updated dependencies [bae0c6b]
- Updated dependencies [c02e2d0]
- Updated dependencies [8e8d5b8]
  - @backcast/connectors-sdk@0.22.0
  - @backcast/db@0.22.0
  - @backcast/core@0.22.0
  - @backcast/warehouse@0.22.0
  - @backcast/goals@0.22.0
  - @backcast/semantic@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [e4dd7c0]
- Updated dependencies [3edd1c7]
- Updated dependencies [be3df4b]
- Updated dependencies [97ddd63]
- Updated dependencies [96a4338]
- Updated dependencies [4dbf516]
- Updated dependencies [6266fb6]
- Updated dependencies [0adc04f]
- Updated dependencies [30b88a9]
- Updated dependencies [35709e3]
- Updated dependencies [35709e3]
- Updated dependencies [3ab85e6]
  - @backcast/core@0.21.0
  - @backcast/semantic@0.21.0
  - @backcast/db@0.21.0
  - @backcast/warehouse@0.21.0
  - @backcast/goals@0.21.0
  - @backcast/connectors-sdk@0.21.0

## 0.20.0

### Minor Changes

- ce96a1d: Semrush can be connected, in beta (ADR 0022): paste your own Semrush API key (a Business plan with API units), pick a project's domain or type one, and the worker syncs its monthly figures, backlinks and Position Tracking rankings. The account picker says what reading costs in API units before anything is saved. Each Semrush connection has **SEO settings** for its market (the Semrush database) and the brand's competitors, up to 10 domains saved on the brand and read by every SEO connection of it, with an estimate of the units it spends a week and once for history. A key without API access or units is refused when connecting, saying which; a domain with no Position Tracking campaign says so on the connection while its other figures keep syncing. The demo brand gains Semrush data, with two competitors.

  Upgrade: none.

### Patch Changes

- Updated dependencies [00f5887]
- Updated dependencies [bf17c0d]
- Updated dependencies [5f697dc]
- Updated dependencies [de98539]
- Updated dependencies [9c0909d]
- Updated dependencies [9b183a0]
- Updated dependencies [b1e32bd]
- Updated dependencies [ca3ea18]
- Updated dependencies [01965bf]
- Updated dependencies [1a77f76]
- Updated dependencies [5afe453]
- Updated dependencies [bcb7bac]
- Updated dependencies [c2efebf]
- Updated dependencies [168a968]
- Updated dependencies [1537002]
- Updated dependencies [0e8b646]
- Updated dependencies [2134693]
- Updated dependencies [ce96a1d]
- Updated dependencies [24d6604]
- Updated dependencies [8ee1e7e]
- Updated dependencies [34d1d3c]
- Updated dependencies [4b5b332]
  - @backcast/semantic@0.20.0
  - @backcast/core@0.20.0
  - @backcast/db@0.20.0
  - @backcast/warehouse@0.20.0
  - @backcast/connectors-sdk@0.20.0
  - @backcast/goals@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [67fd1f8]
- Updated dependencies [071f0ff]
- Updated dependencies [a00eb29]
- Updated dependencies [85a4e65]
- Updated dependencies [1b85b5b]
- Updated dependencies [44c3fd2]
- Updated dependencies [c5d13dc]
- Updated dependencies [dd29922]
- Updated dependencies [144cb22]
  - @backcast/db@0.19.0
  - @backcast/semantic@0.19.0
  - @backcast/warehouse@0.19.0
  - @backcast/core@0.19.0
  - @backcast/goals@0.19.0
  - @backcast/connectors-sdk@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [60c7108]
- Updated dependencies [3e0ffbc]
- Updated dependencies [4879815]
- Updated dependencies [bef4869]
- Updated dependencies [0bf0c5e]
- Updated dependencies [38abddd]
- Updated dependencies [770780e]
- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
- Updated dependencies [62347bf]
- Updated dependencies [78d80a9]
- Updated dependencies [aec9c9b]
- Updated dependencies [d5410a8]
- Updated dependencies [86636bc]
- Updated dependencies [a81f95d]
- Updated dependencies [036e1da]
- Updated dependencies [76e92f4]
- Updated dependencies [afe3d8d]
  - @backcast/warehouse@0.18.0
  - @backcast/db@0.18.0
  - @backcast/goals@0.18.0
  - @backcast/semantic@0.18.0
  - @backcast/core@0.18.0
  - @backcast/connectors-sdk@0.18.0

## 0.17.0

### Patch Changes

- a498410: Blends become custom metrics (ADR 0045). Migration 0093 copies each blend into a custom metric of the same key and name, across its sources (`metric.<key>`): a sum adds its parts, a ratio divides its sums times its multiplier, a calculated blend keeps its steps. Saved reports, report versions and templates, targets and custom metrics that read `blend.<key>` are rewritten to `metric.<key>`, and the blend tables go. The Blends section of the Fields page, the blend mark, a blend's parts under its number and beside it in CSV files, `blend.` keys, `meta.blends`, the rows' `parts`, MCP's `blends` and a target's `blend`, and the assistant's "blend not named" check are gone. A target on efforts across platforms still shows each platform's part, with no blend mark. Removed exports: the blend schemas of `@backcast/core` (`Blend`, `BlendDefinition`, `isBlendKey`, `QueryBlend`, `ToolBlend` and the rest), the blend helpers of `@backcast/db`, and `checkBlend`, `checkBlendDefinition` and `queryBlendedMetrics` of `@backcast/semantic`.

  Upgrade: blends are custom metrics now, asked for as `metric.<key>` instead of `blend.<key>`. Saved reports, targets and templates are rewritten for you; change saved API calls, MCP prompts and dashboards outside Backcast that ask for `blend.` keys or read `meta.blends` or `parts`. A blend's change log becomes one entry, as it stands. Back up before you upgrade: the down migration brings the blend tables back empty.

- b2947a5: A custom metric may read any sources your team picks (ADR 0045). The builder saves a custom metric whatever it reads: one of one source is still asked for as `metric.<key>@<source>`, and one of several as `metric.<key>`, with no source. There's no "it will be a blend" notice or **Save blend** button any more. In the query API, `meta.metrics` gives each custom metric's `source` (null across sources) and `sources`, every source it reads; one that adds more than one ad platform's own conversions carries `attribution_overlap`. Targets can be set on one. The demo's **Paid cost per order** is now a custom metric.
- 31cad81: Lookups, custom metrics and the fields a team picks from its sources are always on: `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` are gone, with `lookupTablesEnabled`, `customMetricsEnabled` and `sourceFieldsEnabled` in `@backcast/core` (ADR 0043, 0044). An install that set one to `off` now shows, answers and syncs what it had turned off; what was saved while it was off is kept and comes back as it was.

  Upgrade: the switches no longer exist. Self-hosters: remove `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` from your environment if you set them; they're ignored, and nothing turns these features off.

- Updated dependencies [a498410]
- Updated dependencies [b2947a5]
- Updated dependencies [575739c]
- Updated dependencies [484b533]
- Updated dependencies [71dba73]
- Updated dependencies [4bb9b53]
- Updated dependencies [0bae06c]
- Updated dependencies [062ffc5]
- Updated dependencies [31cad81]
- Updated dependencies [f5aee50]
- Updated dependencies [bcae581]
- Updated dependencies [2b91c4f]
- Updated dependencies [a4eaa1d]
- Updated dependencies [6955e12]
  - @backcast/core@0.17.0
  - @backcast/db@0.17.0
  - @backcast/semantic@0.17.0
  - @backcast/goals@0.17.0
  - @backcast/warehouse@0.17.0
  - @backcast/connectors-sdk@0.17.0

## 0.16.0

### Minor Changes

- 419f12b: The demo brand comes with custom metrics (ADR 0044): Brand search spend (a filter), Brand search share of spend and Meta cost per click (calculations over one source), and Paid cost per order (a calculated blend across Google Ads, Meta Ads and Shopify). They're made once, through the same checks as the Fields page's builder, and kept whatever `BACKCAST_CUSTOM_METRICS` says. The custom metric and blend helpers take a null maker for what Backcast makes.

  Upgrade: none

- b2e0378: Lookups in reports and MCP (ADR 0043, step 7), behind `BACKCAST_LOOKUP_TABLES`: a report's breakdown and filter pickers list the brand's lookups under their source ("Funnel step · Google Analytics 4, from Event"), every report view, CSV and share page names them, a lookup a report or saved version reads can only be archived, and MCP's `list_dimensions` lists lookups with `kind: "lookup"` and the source, dimension and entry count they name. The demo brand gains an invented lookup naming its GA4 funnel events.
- a80c029: "From your sources" on the Fields page (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`: a card per source in reports listing its picked fields with their status, and "Add fields", which reads the source's catalog through its accounts' own sign-ins, searchable and grouped, with what can't be offered grayed and why. Picks pause, resume and, while nothing reads them, are removed. The demo picks GA4's form id and Google Ads' ad network type.
- c1577a3: A source's picked fields in reports and targets (ADR 0044, Stack A step 7), behind `BACKCAST_SOURCE_FIELDS`. The report builder lists picked metrics under their source and picked dimensions among the breakdowns and filters, and reports name both by their platform's labels. A module whose values overlap by a picked dimension shows no total row, on the page or in its CSV file, and says why; one an account left out by not picking the dimension names that account. Targets can be set on picked metrics, paced when they add up over days. The demo picks an invented GA4 quote value.

### Patch Changes

- Updated dependencies [5982125]
- Updated dependencies [9101414]
- Updated dependencies [6048eaa]
- Updated dependencies [0418167]
- Updated dependencies [317831c]
- Updated dependencies [bf21b27]
- Updated dependencies [aea2c21]
- Updated dependencies [419f12b]
- Updated dependencies [3755d5f]
- Updated dependencies [e0dd873]
- Updated dependencies [db9771f]
- Updated dependencies [fcb2fa8]
- Updated dependencies [f8b577a]
- Updated dependencies [ef41507]
- Updated dependencies [4e54342]
- Updated dependencies [11a12c6]
- Updated dependencies [b2e0378]
- Updated dependencies [674251d]
- Updated dependencies [2dd9e6b]
- Updated dependencies [bb49248]
- Updated dependencies [a09cf1f]
- Updated dependencies [311269b]
- Updated dependencies [e913b61]
- Updated dependencies [9a924d1]
- Updated dependencies [2b68136]
- Updated dependencies [d5feecf]
- Updated dependencies [c1577a3]
- Updated dependencies [41d7329]
- Updated dependencies [1d2db8d]
- Updated dependencies [0c8c3e0]
- Updated dependencies [e8a5fae]
  - @backcast/core@0.16.0
  - @backcast/db@0.16.0
  - @backcast/semantic@0.16.0
  - @backcast/connectors-sdk@0.16.0
  - @backcast/warehouse@0.16.0
  - @backcast/goals@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [c6b3a10]
- Updated dependencies [eb20048]
- Updated dependencies [138c7df]
- Updated dependencies [536893e]
- Updated dependencies [3467998]
- Updated dependencies [572b319]
- Updated dependencies [f08cc25]
- Updated dependencies [4b7d7ba]
- Updated dependencies [41ecdb0]
- Updated dependencies [7e4f378]
- Updated dependencies [4ed98fa]
- Updated dependencies [2a2f340]
  - @backcast/db@0.15.0
  - @backcast/goals@0.15.0
  - @backcast/connectors-sdk@0.15.0
  - @backcast/warehouse@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [406d3f1]
- Updated dependencies [7c30bcb]
- Updated dependencies [ffb330a]
- Updated dependencies [409e25e]
- Updated dependencies [b62c06b]
- Updated dependencies [7b87162]
- Updated dependencies [290c3f5]
  - @backcast/db@0.14.0
  - @backcast/warehouse@0.14.0
  - @backcast/goals@0.14.0
  - @backcast/connectors-sdk@0.14.0

## 0.13.0

### Minor Changes

- 1993eb6: Ad platform detail below the campaign (ADR 0035). The ad connectors read more of each account, and reports split ad metrics by ad group, ad, device, keyword and search term.

  What each connector now reads:

  - **Google Ads**, every 6 hours: performance by ad group, Performance Max asset group, ad and device, with ad names, types and landing pages; keywords with their match types; search terms, Performance Max's too, capped per ad group and day with the rest folded into one row; and conversion actions by ad group. Campaign totals add all and view-through conversions, cart data revenue, engagements, and video views and watch depth; video counts and engagements stay empty on campaign types that can't serve video, where Google reports 0. Search impression share is kept as the eligible and lost impressions behind it, marking days Google reported only as "under 10%" or "over 90%".
  - **Meta Ads**: ad sets, ads with their format and landing page, devices, actions by ad and by device, and video plays at every level.
  - **TikTok Ads**: ad groups, ads with their format and landing page, conversions by ad, and the 25%, 50% and 75% watch counts.
  - **LinkedIn Ads**, every 6 hours: each ad (creative) per day, with spend, impressions, clicks, video views and conversions, and its name, format, status and landing page. Campaigns and ads also read how far video plays got (25%, 50%, 75%, the end), and each campaign's group is kept. LinkedIn has no ad groups, so its ads have none.
  - **Choozle**: ad groups (line items) and their pixel conversions, from the report it already reads.

  Migration 0065 adds the tables and columns. LinkedIn's landing page clicks and TikTok's 2-second, 6-second and complete video views also fill in from data Backcast already holds.

  New breakdowns, in queries and in the report builder: Ad group, Ad, Ad format, Landing page, Device, Keyword, Match type, Search term and Campaign group (`ad.ad_group`, `ad.ad`, `ad.ad_type`, `ad.landing_page`, `ad.device`, `ad.keyword`, `ad.match_type`, `ad.search_term` and `ad.campaign_group`). Ad groups and ads with the same name are one row. Ad conversions, ad leads, link clicks, post engagements, appointments, and attributed orders and revenue split by ad group, ad and device, and Google's own conversions by every ad breakdown. A group, ad or device that spent with none of an action shows 0, not no data. A platform a breakdown doesn't cover (such as Meta's purchases by keyword) is left out, with one `not_by_dimension` warning naming it.

  New metrics: Google Ads' all conversions and their value, view-through conversions and cart revenue; 2- and 6-second video views, ThruPlays, video watched to 25%, 50% and 75% and completions, with video view rate, video completion rate and cost per ThruPlay counted only on the rows that report them; and Google's search impression share and the shares lost to budget and to rank. Search impression shares are Google's estimates, so they show with "≈" in reports, the Overview and dashboards and say why on hover, and an `approximate_bound` warning marks days Google reported only as a bound. **Link clicks** also counts LinkedIn's landing page clicks, beside Meta's link clicks.

  The demo workspace has all of it for Google Ads and Meta Ads, including a few days under Google's 10% impression share bound and both platforms' reach per week and month, per campaign and for the account, with each breakdown adding up exactly to its campaigns.

- f27bdb0: GA4 loads and reports items and users (ADR 0033).

  Items: items viewed, added to cart, checked out and purchased, item revenue and the item view-to-purchase rate, by product, for each day's 2,000 most viewed items. They split by the new `web.item_name`, `web.item_brand` and `web.item_category` dimensions.

  Users: users, total users and returning users, as GA4 counts them for a whole day, a Monday-to-Sunday week or a calendar month, by channel group and for the whole property. A person who visits on two days is one user, so users are never added up across days or channels: any other span has no value, and a new `not_by_period` warning says why.

  Migration 0066 adds the four tables, with row level security. The demo store has all of it.

- c272583: GA4 loads and reports much more of a property's data (ADR 0033).

  The sessions report adds new users, events, add-to-carts, checkouts, purchases, purchase revenue and event value, and five new streams split the same sessions by campaign, by device and new or returning, by landing page, by page and by event name. Paths are stored without query strings, and pages and landing pages keep each day's 2,000 biggest, with the rest folded into one row. Migration 0063 adds the columns and tables, with row level security, and has every GA4 connection load its last year of sessions again so the new columns have history.

  New metrics: new users, events, add-to-carts, checkouts, site purchases, purchase revenue and event value, with bounce rate, average engagement time per session, views and events per session, add-to-cart, checkout, site conversion and cart-to-purchase rates, average purchase value, revenue per session and new user share. Funnel rates count only sessions on rows that report the funnel, so days loaded before this release don't pull them down. Times show as minutes and seconds.

  Queries and reports group and filter by `web.campaign`, `web.device`, `web.new_vs_returning`, `web.landing_page`, `web.page` and `web.event_name`, read only when a query asks for them. A filter value, in a query, a report module or a report control, can now be up to 500 characters, for long page paths. The demo store has all of it.

- 8e5fac0: Reports by country and region (ADR 0031). Backcast now records where sessions, orders and sales happened, at state or province level and never finer:

  - GA4 adds a stream of sessions by country, region and channel group.
  - Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on the order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place.

  Queries group and filter by `geo.country` and `geo.region`: GA4 metrics (all but leads), and Shopify orders, sales and AOV by each order's place. Other metrics answer null with `not_by_dimension`. The report builder offers both as breakdowns, and reports show a country by its name.

  A report chart by country or by state or region can be drawn as a map: one metric shaded on the world by country or on US states, with the largest places listed under it and every place in a table. The outlines (US Census Bureau and Natural Earth, public domain) are served by Backcast itself and fetched only by a page with a map.

  The demo brand's sessions and orders are spread across every US state and a few places abroad.

- ddad6d3: Distinct customers and cohorts from Shopify (ADR 0034). Shopify orders and their sales now keep a pseudonymous customer key: the workspace's keyed hash of the customer's Shopify ID. The ID itself is never stored.

  The connector reads the customer only where the app was granted the optional `read_customers` scope. A shop that refuses level 1 protected customer data loads its orders with no key, as it already does without addresses. Guest checkouts and test orders have no key.

  New metrics:

  - **Customers** and **Returning customers** count each customer once per period and group, across a workspace's stores, never by adding up the days' counts.
  - **Orders per customer**, **Revenue per customer** and **Returning customer share** are built from them and from the orders and net sales that have a customer key, so guest checkouts are left out of both parts.

  A new dimension, `customer.cohort`, is the month of a customer's first order.

  Shopify's `customers/redact` webhook now erases the customer in the workspace at once: their pseudonym is cleared from every order, sale line and raw row, and kept on an erasure list so later syncs and reloads land them as nobody. `customers/data_request` logs how many orders hold the pseudonym.

  Migration 0070 adds the customer key to Shopify sales, workspace-wide customer indexes and the erasure list. It also builds an index on `raw.records`, which Postgres can't build concurrently on a partitioned table, so on a large raw table, raw writes wait while it builds.

- a57657c: Shopify orders and their sales now record new vs returning customers and where the order came from (ADR 0034). New vs returning comes from Shopify's customer order index, so no customer ID is read. Each order also keeps its sales channel, first discount code, and the last visit before it: landing page path, referring host, visit source and UTM tags. Migration 0067 adds the columns to Shopify orders and sales.

  New metrics: new and returning customer orders, new and returning customer revenue, returning customer rate and cost per new customer.

  Orders and sales split and filter by `order.customer_type`, `order.sales_channel`, `order.discount_code`, `order.landing_page`, `order.referring_site`, `order.visit_source` and `order.utm_*`.

  Syncs read orders in smaller pages (100, down from 250). Orders loaded before the upgrade have none of this until the next full reload. The demo store's orders carry it.

- c277224: Shopify sales lines keep the product they sold (ADR 0034): the title and variant as sold, the vendor, the SKU and the product type (migration 0064). Queries, reports, the MCP server and the assistant can split and filter sales, discounts, returns, taxes and units by `product.title`, `product.variant`, `product.vendor`, `product.type` and `product.sku`. Orders and AOV answer null with a `not_by_dimension` warning. Syncs read sales in smaller pages (25 orders, down from 40). Sales loaded before the upgrade have no product until the next full reload. The demo store sells a small coffee catalog.
- 1993eb6: A YouTube connector, and organic social reporting (ADR 0022). Connect a YouTube channel by signing in with Google through one of the workspace's Google clients and picking the channel, or by pasting a client and refresh token. YouTube is listed under Apps beside the other Google connectors, and its docs page covers setup and what it loads. For one channel, it reads:

  - daily views, watch minutes, likes, comments, shares, and subscribers gained and lost, in Pacific days, restated for 60 days;
  - each day's top 200 videos, with titles, formats (video, Short or live) and lengths, and an `(other)` row for the rest of the day;
  - each day's views and watch time by traffic source and content type, restated for 60 days;
  - the channel's subscriber and public video counts, as read each day.

  The data lands in new organic social tables that every organic social source will share (migrations 0071 and 0072): accounts, posts, each account's daily totals, a daily breakdown by post that still adds up to the totals, traffic sources, and a daily snapshot of follower and post counts. A figure a platform doesn't report is empty, never 0.

  New metrics: social impressions, video views, watch time, clicks, likes, comments, shares and engagements; follower gains, paid gains, losses and net change; and the follower count, which adds up each account's latest count in the period. Average view duration and social engagement rate count only the rows that report both their parts. A value that includes YouTube's rounded subscriber count carries a `rounded_count` warning. Video views, watch time and average view duration split by the new `social.traffic_source` and `social.content_type` dimensions.

  The demo workspace has a YouTube channel: a year of long-form videos, Shorts and live tastings, with traffic sources, each day adding up exactly to the channel, and a rounded subscriber count.

### Patch Changes

- 97d4e6b: The quick start loads its demo safely on slow machines. A demo load that runs past five minutes is
  no longer given up on and started again from the beginning: the running load keeps its job alive,
  and a retry waits for a load still in progress and then finds the demo loaded instead of loading
  it a second time.
- Updated dependencies [1993eb6]
- Updated dependencies [1993eb6]
- Updated dependencies [1993eb6]
- Updated dependencies [92cc6e7]
- Updated dependencies [1993eb6]
- Updated dependencies [3b9cc7c]
- Updated dependencies [97d4e6b]
- Updated dependencies [aaff27e]
- Updated dependencies [f27bdb0]
- Updated dependencies [c272583]
- Updated dependencies [08229ec]
- Updated dependencies [a5d3994]
- Updated dependencies [796d129]
- Updated dependencies [5e0337c]
- Updated dependencies [d57c9a2]
- Updated dependencies [8e5fac0]
- Updated dependencies [74b724a]
- Updated dependencies [3b44f04]
- Updated dependencies [ddad6d3]
- Updated dependencies [a57657c]
- Updated dependencies [c277224]
- Updated dependencies [65aaf1a]
- Updated dependencies [1993eb6]
  - @backcast/db@0.13.0
  - @backcast/warehouse@0.13.0
  - @backcast/connectors-sdk@0.13.0
  - @backcast/goals@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [b325694]
- Updated dependencies [98bb177]
- Updated dependencies [7c4c407]
- Updated dependencies [282735f]
  - @backcast/db@0.12.0
  - @backcast/warehouse@0.12.0
  - @backcast/goals@0.12.0
  - @backcast/connectors-sdk@0.12.0

## 0.11.0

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
- Updated dependencies [bbdd92e]
- Updated dependencies [4317a6d]
- Updated dependencies [1f3b1e1]
- Updated dependencies [3109495]
- Updated dependencies [349b9f0]
  - @backcast/db@0.11.0
  - @backcast/warehouse@0.11.0
  - @backcast/goals@0.11.0
  - @backcast/connectors-sdk@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [fd0182b]
- Updated dependencies [95b4a4f]
- Updated dependencies [2991a2e]
- Updated dependencies [5d6f9b8]
- Updated dependencies [6cc9317]
- Updated dependencies [a5deccd]
- Updated dependencies [c15f87f]
  - @backcast/goals@0.10.0
  - @backcast/db@0.10.0
  - @backcast/warehouse@0.10.0
  - @backcast/connectors-sdk@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/db@0.9.0
  - @backcast/goals@0.9.0
  - @backcast/warehouse@0.9.0
  - @backcast/connectors-sdk@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [85964db]
  - @backcast/warehouse@0.8.0
  - @backcast/db@0.8.0
  - @backcast/goals@0.8.0
  - @backcast/connectors-sdk@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0
  - @backcast/warehouse@0.7.0
  - @backcast/goals@0.7.0
  - @backcast/connectors-sdk@0.7.0

## 0.6.0

### Minor Changes

- 17da177: Each brand has a **Conversions** tab: for a month, every Google Ads and Meta conversion action with its category, count, share and value, a check that Google's actions add up to its own conversions total, and Meta's overlapping types listed apart so nothing is counted twice.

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
  - @backcast/goals@0.6.0
  - @backcast/warehouse@0.6.0
  - @backcast/connectors-sdk@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [25934c4]
- Updated dependencies [217cfd1]
- Updated dependencies [e37e448]
- Updated dependencies [e4d8bac]
- Updated dependencies [aa1bdc0]
  - @backcast/db@0.5.0
  - @backcast/goals@0.5.0
  - @backcast/warehouse@0.5.0
  - @backcast/connectors-sdk@0.5.0

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- bd9baba: Loading the demo now turns its campaigns and flows into efforts, as the worker does after each sync (ADR 0011), so the goals screens have something to show. A reload makes none twice and keeps any engagements set on them. `demoLoaded` also needs those efforts, so a demo loaded before this change loads once more on the next boot.
- bd9baba: Run the browser checks in CI. `pnpm --filter @backcast/demo load` loads the demo workspace into a migrated database in the foreground, for CI and local e2e databases. The Playwright config keeps a trace and a screenshot of each failed test, and never reuses a stray server in CI.

### Patch Changes

- Updated dependencies [31fe64a]
- Updated dependencies [cca33f5]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [25a3e0f]
- Updated dependencies [31fe64a]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [16394ba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [0fdee50]
- Updated dependencies [fdf23e6]
  - @backcast/db@0.4.0
  - @backcast/goals@0.4.0
  - @backcast/warehouse@0.4.0
  - @backcast/connectors-sdk@0.4.0

## 0.3.0

### Patch Changes

- b971654: Add the workspace and client lists. Home lists the workspaces you belong to and opens the only one directly; a workspace page lists its clients with their reporting currency and time zone. A workspace you don't belong to is a 404. With `BACKCAST_DEMO=on`, someone with no workspaces can open the demo workspace. `@backcast/db` adds `workspacesForUser`, `withMember` (runs inside a workspace only after checking membership in the same transaction), `listClients`, `getClient`, `workspaceExists` and `addMember`. `@backcast/demo` exports `DEMO_WORKSPACE` alone from `@backcast/demo/workspace`.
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
  - @backcast/warehouse@0.3.0
  - @backcast/connectors-sdk@0.3.0

## 0.2.0

### Minor Changes

- 471d7fa: Add the Google Ads and Meta mappings into `wh` (campaign facts, conversion actions and their names), let a window mapping upsert names into a dimension table, and reshape the demo's ad streams to the streams those mappings read.
- e9cb914: Add `loadDemo`, which creates the demo workspace and loads the demo year through `raw` and `wh` with the real mappings, idempotently.
- 5d5fe95: Load the demo workspace on first boot when `BACKCAST_DEMO=on` (on by default in the quick start): the worker queues an exclusive `demo.load` job unless every demo stream is already recorded as synced over the whole year.
- e509e34: Add the Klaviyo mappings into `wh` (campaign and flow sends by channel, with their names), and reshape the demo's email streams to the streams those mappings read.
- bcc67d0: Add the Shopify mappings into `wh` (sale lines and orders, restated by order and dated in the client's reporting zone) with a registry of group loaders, and reshape the demo's Shopify data into orders and sale lines, returns included.
- 479f9e4: Add the GA4 and Search Console mappings into `wh` (sessions by channel, key events by name, search by device and by capped query) and an exact `multiplyDecimal`, and reshape the demo's web and search streams to the streams those mappings read.

### Patch Changes

- Updated dependencies [471d7fa]
- Updated dependencies [fb43ca4]
- Updated dependencies [72b5934]
- Updated dependencies [21b5eb9]
- Updated dependencies [3d5b631]
- Updated dependencies [17f2f1b]
- Updated dependencies [103cb2d]
- Updated dependencies [b15c921]
- Updated dependencies [e509e34]
- Updated dependencies [bcc67d0]
- Updated dependencies [9b30b08]
- Updated dependencies [260fdc5]
- Updated dependencies [67de72a]
- Updated dependencies [479f9e4]
  - @backcast/warehouse@0.2.0
  - @backcast/db@0.2.0
  - @backcast/connectors-sdk@0.2.0

## 0.1.0

### Minor Changes

- efd0be5: Add a seeded generator for a year of demo data across Shopify, Google Ads, Meta, GA4, Search Console and Klaviyo.
