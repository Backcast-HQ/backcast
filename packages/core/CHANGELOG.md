# @backcast/core

## 0.15.0

### Minor Changes

- 138c7df: Blends in the database (ADR 0042, step 2): tables for a team's blends, their change log and the ready-made blend offers, with the schemas and helpers to make, edit, archive, delete, accept and decline them. Nothing reads them yet, and they stay behind `BACKCAST_SOURCED_METRICS`.
- d3c94f6: MCP names sources and blends (ADR 0042, step 8), behind `BACKCAST_SOURCED_METRICS`. With a brand, `list_metrics` gives each metric the sources the brand has for it, and lists the brand's sources and its blends with their parts. `target_pacing` names each target's source, gives a blend's target its parts and their values, and says in words why a target on several sources added together isn't measured. The server's instructions and the tools' descriptions say Backcast never adds sources together on its own, and that a blend is the team's, with its parts. Every new field is optional, and with the flag off the tools answer as before.
- 4b7d7ba: Blends in the query API (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: ask for a team's blend as `blend.<key>`, a sum or a ratio of sums of sourced parts, each converted on its own day first. Every row carries the blend's `parts`, `meta.blends` describes it, and a blend of several platforms' own claims warns `attribution_overlap`. A blend is checked against the metric catalog before it's stored.
- 1b9ca86: Sources in query answers (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: `meta.sources` names each source a sourced query read and its connections, `group_by` and `filter` take `connection`, bare keys warn `source_required` with the sourced keys the brand has for them, and a sourced key for a platform that never reports the column, such as `thruplays@google-ads`, is refused.
- 7e4f378: What the move to sources changes is recorded as Backcast's (ADR 0042, step 9, behind `BACKCAST_SOURCED_METRICS`): a report's history entry can be Backcast's own, targets gain a change log (a target pointed at a blend a person accepted is now logged as theirs), an offer the migration makes keeps the old metric it replaces and that metric's value, and each brand's migration is recorded once it's done. Nothing writes these yet but the acceptance of a blend.
- b07f5cb: Sourced metric keys (ADR 0042, step 1), behind `BACKCAST_SOURCED_METRICS`, off by default: the query API takes `<metric>@<source>`, such as `spend@meta-ads` or `custom.offline_leads@<connection id>`, and reads each source on its own, never adding two.
- 2a2f340: Targets read one source or a team's blend (ADR 0042, step 7), behind `BACKCAST_SOURCED_METRICS`. A new target picks a metric under the source it reads, or a blend, and says so ("spend from Meta Ads"); a blend's target is marked **Blend** and lists each part's value. A target set before on a metric that adds several sources together isn't measured, and says which sources it added, until the team sets one on a source or a blend. MCP's `target_pacing` gives that as `source_required`.

### Patch Changes

- 430dba1: Blends on the Fields page (ADR 0042, step 4, first part): behind `BACKCAST_SOURCED_METRICS`, the Fields page lists a brand's blends, each with its value over the last 30 days and every part beside it, who made and last changed it, and its change log. Owners and admins archive and restore them.
- 41ecdb0: Reports read sources and blends (ADR 0042, step 6), behind `BACKCAST_SOURCED_METRICS`: a module takes metrics with their source (`spend@meta-ads`) and a team's blends, each labeled with its source ("Spend · Meta Ads"), and a blend is marked **Blend** with its parts one step away. The builder lists metrics by source, then blends; a CSV names each source and puts a blend's parts beside it. A blend a report reads can't be deleted, only archived.

## 0.14.0

### Minor Changes

- 7c30bcb: Each new account remembers where its sign-up came from: the first-touch `utm_source`, `utm_medium` and `utm_campaign` on the sign-up page's URL, kept in `users.signup_source` (migration 0073), or null when it had none. Sign-ups through Google and Microsoft keep them too, carried across the provider's round trip in a short-lived cookie. The app shows it nowhere; a host plugin reads it with `signupSource(tx, userId)` from `@backcast/db`, as `backcast_system`, a stable contract like `lastActive`.

### Patch Changes

- 406d3f1: A plugin can start a session as a member (`sessions.operateAs`) from the worker as well as the web app. The link's host comes from the install's settings (`BACKCAST_BASE_URL` and `BACKCAST_WORKSPACE_DOMAIN`), built by `@backcast/core/hosts`, and both processes start a session through one `beginOperateAs`, with the same checks: https except on localhost, the host's `onOperateAs` before the link is returned, and the TTL.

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

- 1993eb6: Reach and frequency from the ad platforms (ADR 0035). Once a day, Google Ads, Meta Ads, LinkedIn Ads and TikTok Ads read reach (unique people) per Monday-to-Sunday week and per calendar month, with the same period's impressions:

  - Google Ads: for each video, display, Demand Gen and app campaign.
  - Meta Ads: for each campaign and the whole ad account.
  - LinkedIn Ads: approximate member reach, for each campaign and the whole ad account, in UTC weeks and months, with weeks going back about six months, as LinkedIn's daily data does.
  - TikTok Ads: for each campaign and the whole advertiser.

  Reach is kept at the platform's own week or month (migration 0068), and a period's reach is never added to another's, or across campaigns. **Reach** reads it, and the new **Frequency** metric divides the period's impressions by its reach. A row has a value only when it covers exactly one stored week or month of one account, or of one campaign when split or filtered by campaign. Anything wider is null, with a new `not_by_period` warning, never a sum.

- 19a46a5: A field's rule can match when any of its conditions is true, not only all of them, and can hold a group of conditions that combines its own way, such as "platform is Google Ads, and the name contains brand or search". Rules saved before keep matching as they did.
- f27bdb0: GA4 loads and reports items and users (ADR 0033).

  Items: items viewed, added to cart, checked out and purchased, item revenue and the item view-to-purchase rate, by product, for each day's 2,000 most viewed items. They split by the new `web.item_name`, `web.item_brand` and `web.item_category` dimensions.

  Users: users, total users and returning users, as GA4 counts them for a whole day, a Monday-to-Sunday week or a calendar month, by channel group and for the whole property. A person who visits on two days is one user, so users are never added up across days or channels: any other span has no value, and a new `not_by_period` warning says why.

  Migration 0066 adds the four tables, with row level security. The demo store has all of it.

- c272583: GA4 loads and reports much more of a property's data (ADR 0033).

  The sessions report adds new users, events, add-to-carts, checkouts, purchases, purchase revenue and event value, and five new streams split the same sessions by campaign, by device and new or returning, by landing page, by page and by event name. Paths are stored without query strings, and pages and landing pages keep each day's 2,000 biggest, with the rest folded into one row. Migration 0063 adds the columns and tables, with row level security, and has every GA4 connection load its last year of sessions again so the new columns have history.

  New metrics: new users, events, add-to-carts, checkouts, site purchases, purchase revenue and event value, with bounce rate, average engagement time per session, views and events per session, add-to-cart, checkout, site conversion and cart-to-purchase rates, average purchase value, revenue per session and new user share. Funnel rates count only sessions on rows that report the funnel, so days loaded before this release don't pull them down. Times show as minutes and seconds.

  Queries and reports group and filter by `web.campaign`, `web.device`, `web.new_vs_returning`, `web.landing_page`, `web.page` and `web.event_name`, read only when a query asks for them. A filter value, in a query, a report module or a report control, can now be up to 500 characters, for long page paths. The demo store has all of it.

- bf88b41: Queries and reports can group and filter by a source's own breakdowns (ADR 0032): GA4's session channel group, source and medium (`web.channel_group`, `web.source` and `web.medium`), and Search Console's query and device (`search.query` and `search.device`). In the report builder, a module's breakdown and filters offer them as **GA4 channel**, **GA4 source**, **GA4 medium**, **Search query** and **Search device**, beside platform, campaign and the brand's fields. Devices read as Desktop, Mobile and Tablet, and a filter picker lists at most 500 values.

  A metric whose source lacks the breakdown answers null with `not_by_dimension`, never 0, and the builder says its source doesn't report it. Search Console's query breakdown leaves out the long tail Search Console folds together. A breakdown by one of these that would return more than 100,000 rows (periods times groups) is refused; campaign and custom breakdowns are unchanged. The MCP server's tool descriptions list the new dimensions.

- a0f085a: A platform's day counts as the brand's day of the same date, without a warning on every chart (ADR 0028), and the query API no longer returns `time_zone_mismatch`. Instead, the connections list notes a connection whose days are counted in a different time zone from the brand's, the account picker marks those accounts when you connect, and a GA4 connection says how to change the property's time zone. A new docs page, Time zones, explains which sources are exact (Shopify, HubSpot) and why ad and analytics platforms' days can't be shifted.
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
- 65aaf1a: Backcast tells you when a new version is out. Once a day the worker checks GitHub's public releases, sending nothing about the install (migration 0058). Owners and admins then see a notice when a newer release is out, with links to its release notes and the upgrade guide. A release after a security fix shows as a warning that can only be put off until the next day, and workspace owners get one email about it when email is set up. Set `BACKCAST_UPDATE_CHECK=off` to turn the check and the notice off.

  Upgrade: none

- 1993eb6: A YouTube connector, and organic social reporting (ADR 0022). Connect a YouTube channel by signing in with Google through one of the workspace's Google clients and picking the channel, or by pasting a client and refresh token. YouTube is listed under Apps beside the other Google connectors, and its docs page covers setup and what it loads. For one channel, it reads:

  - daily views, watch minutes, likes, comments, shares, and subscribers gained and lost, in Pacific days, restated for 60 days;
  - each day's top 200 videos, with titles, formats (video, Short or live) and lengths, and an `(other)` row for the rest of the day;
  - each day's views and watch time by traffic source and content type, restated for 60 days;
  - the channel's subscriber and public video counts, as read each day.

  The data lands in new organic social tables that every organic social source will share (migrations 0071 and 0072): accounts, posts, each account's daily totals, a daily breakdown by post that still adds up to the totals, traffic sources, and a daily snapshot of follower and post counts. A figure a platform doesn't report is empty, never 0.

  New metrics: social impressions, video views, watch time, clicks, likes, comments, shares and engagements; follower gains, paid gains, losses and net change; and the follower count, which adds up each account's latest count in the period. Average view duration and social engagement rate count only the rows that report both their parts. A value that includes YouTube's rounded subscriber count carries a `rounded_count` warning. Video views, watch time and average view duration split by the new `social.traffic_source` and `social.content_type` dimensions.

  The demo workspace has a YouTube channel: a year of long-form videos, Shorts and live tastings, with traffic sources, each day adding up exactly to the channel, and a rounded subscriber count.

### Patch Changes

- d57c9a2: Operate as (ADR 0030): a plugin can start a time-limited session as a workspace member, so a host's support staff, or an admin helping a colleague, sees exactly what that member sees.

  - Plugins get `core.sessions`, with `operateAs`, `endOperateAs` and `current`. It's optional on `CoreServices`, so code that builds one still compiles. A new optional host service, `onOperateAs`, hears when each session starts and ends.
  - A session opens from a one-use link that works for 2 minutes, lasts at most 30 minutes, never renews, needs https (except on localhost), and leaves the member's own sign-in alone. Migration 0059 stores sessions, keeping only hashes of the link's and the session cookie's tokens.
  - A session is read only unless the plugin asks for `write`, and even then the server allows only a listed set of changes to a brand's setup and reports. It refuses changes to members and roles, API keys, connection credentials, sharing and billing, adding brands, backfills, deletes, and the member's own settings.
  - Every page shows a banner that can't be closed, with **End session**, and hides the host's own links. Logs scrub a link's token from its path.

## 0.12.0

No changes in this release.

## 0.11.0

### Minor Changes

- aa44345: The AI assistant's server side (ADR 0024): a turn runs the eight MCP read tools in process, as the person on one brand, plus an exact `compute` tool; every number in the answer is checked against the turn's queries, run again, and flagged when it doesn't trace; conversations are saved privately per person, with a usage row per answer, a rate of 30 questions in 10 minutes and the workspace's monthly token limit. The MCP read tools now take a reader rather than an API key (no change to what they answer), and the data marking moves to `@backcast/core`. Real-model evals run in a manual or nightly "AI evals" workflow when a key is set, never in PR CI.
- 0605047: Say when data retention removed the data (ADR 0025). With `BACKCAST_WH_RETENTION_MONTHS` set, a query whose range starts before the first day kept carries an additive `data_retention` warning (`months`, `removed_before`) in the API, MCP and the AI. Dashboards, reports, the report builder's tables and charts say "Removed by the data retention setting (N months)" instead of "No data" for a period entirely past the limit, with a note when a range reaches back past it. A target whose period is entirely past the limit says the same, and one partly past isn't judged, saying which days were removed (`data_retention` in MCP's `target_pacing`, with `retention_months` and `removed_before`).
- 349b9f0: Optional warehouse data retention (ADR 0025). `BACKCAST_RAW_RETENTION_MONTHS` and `BACKCAST_WH_RETENTION_MONTHS` keep the current month and the months before it, 13 or more; unset keeps everything, as before. Once a day the worker drops whole monthly partitions past each limit, through a narrow function only the system role may run (migration 0043), logging each one, and syncs hold a shared lock so it never drops a month being written. Loads never write a month past the limit, and never clear a report month raw can no longer refill. `backcast retention --dry-run` lists what would be dropped and drops nothing. The web app and worker refuse a value under 13 months and warn when report data keeps fewer than 25.

## 0.10.0

### Minor Changes

- 0fb38fc: An MCP server at `/mcp` (ADR 0021). Claude and other MCP clients can read a workspace's brands, metric catalog, custom metrics, custom dimensions, metrics (the same answers as `POST /v1/query`), target pacing, engagements, efforts and sync status, using an existing API key as a Bearer token. Keys keep their scope: a key for one brand reads only that brand, and internal targets reach only keys made to see them. Every tool only reads, keeps working in a read-only workspace, and marks the text in its results as data. The tools' inputs and outputs are Zod schemas in `@backcast/core`. See "Connect Claude and other MCP clients" in the docs.
- eb9a340: The query API groups and filters by two built-in breakdowns every brand has, `platform` and
  `campaign_name`, beside custom dimensions, and `filter` also takes a list of up to five filters on
  different dimensions, all of which must match (ADR 0019). Both are additive: a request that worked
  before means the same.

### Patch Changes

- a466234: A connection with no login at all, like the demo workspace's, no longer says "Needs a login" on the Connections and Health pages, or shows under Health's "Needs a login" filter. Once it has data it says "Loaded", with a note that it doesn't sync, and MCP's `sync_status` reports its state as `loaded`. The banner and alert emails already never counted it as down, so now every screen agrees. A connection whose logins need signing in again still says "Needs a login".
- 24ac8c3: Logs and error reports scrub a share link's token from its page's path (`/r/<token>`).
- 2991a2e: Add saved reports' storage and definition format (ADR 0019): the `reports` table (migration 0035)
  with RLS and its `system_all` policy, helpers that check a definition before saving it and refuse
  a save that lost a race, and in `@backcast/reporting` the versioned definition schema, the
  report's own controls (a date range, a comparison and filters on any dimension, each with a
  default and an interactive flag, and the URL parser that keeps only a viewer's picks for
  interactive ones), report date ranges, and the compiler that turns each module into query API
  requests. `@backcast/core` exports `MetricKey` and a browser-safe `@backcast/core/query` entry.
  Nothing in the app uses it yet.

## 0.9.0

### Minor Changes

- 3885862: Show which sheets and CSV files feed each custom metric, and warn when one is summed across more than one. A sheet or CSV connection's card lists the custom metrics it **Feeds** and which other connections each is summed with. The query API adds `meta.custom_metrics` (each custom metric asked for, with the connections in reports that feed it) and a `custom_metric_mixed_sources` warning when a custom metric adds up rows from more than one connection, since custom metrics have no unit yet and the sheets' currencies or units may differ.

## 0.8.0

### Minor Changes

- f465b38: With workspace subdomains on, invitation and connection-alert emails link to the workspace's own host, and a workspace can't take the shared host's label as its address. A new optional `slugPolicy` host service lets a host add its own rules for workspace addresses. Without the setting or a plugin nothing changes.

## 0.7.0

### Minor Changes

- c074482: A connected sheet's number columns load into the warehouse as custom metrics (`custom.<header>`), which the query API reads (ADR 0015, migration 0032).

## 0.6.0

### Minor Changes

- 7db4851: Backcast now tells you when a connection goes down. When a login needs someone to sign in again, or a stream fails two syncs in a row, the brand's Overview and Connections pages show a banner naming it, and the workspace's owners and admins get one email; they get one more when it's syncing again. Each owner and admin can turn the emails off for themselves under **Notifications**. Without email set up, the worker logs each alert instead.
- 0b7f4bf: `POST /v1/query` takes `group_by` and `filter` to split or filter by one of the brand's custom fields (ADR 0014). Grouped rows carry `dimensions`. Spend, impressions, clicks and the rates built from them split by campaign, with each rate a ratio of sums within its group; any other metric answers null with a `not_by_dimension` warning. With `compare`, both sides list the same groups in the same order.
- ab222c2: Custom dimensions (ADR 0014) get their table and helpers: a brand's own fields, made of ordered if/then rules over its campaigns with a fallback, and workspace templates that brands inherit until they override them. Migration 0026 adds `custom_dimensions`. The rule shape is a Zod schema in `@backcast/core`, and the helpers refuse a field that reads one that's missing, turned off or itself. Nothing in the app uses them yet.
- 15213da: Each brand has a **Fields** tab: your own ways to group campaigns, such as channel or funnel stage, built from rules over campaign names, types, platforms and accounts. Every field shows what it resolves to over the last 30 days, with the spend no rule caught and examples of those campaigns. Owners and admins add and edit fields in a dialog whose preview updates as they type, with plain-language tests ("contains", "starts with", "has at least N parts") and a pattern test for regular expressions that explains a broken pattern before it can be saved. Fields can be turned off, removed, or reset to the workspace's.
- 7e6e3e7: Owners and admins choose which conversion actions count as a brand's purchases, on its **Conversions** tab. Attributed orders, revenue, ROAS and cost per order then count only those actions everywhere they're read: reports, targets and the API. The page warns when the choice would count the same purchases twice, for example Meta's pixel purchases beside its deduplicated total, a custom conversion beside the event it's built on, or two Google Ads purchase actions on one account. A query that adds up attributed purchases from more than one ad platform carries a new `attribution_overlap` warning.
- 3d3d8c1: The SMTP sender and its settings move to `@backcast/core/email`, so the worker can send email too. Invitations work as before.

## 0.5.0

No changes in this release.

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- bd9baba: Report Shopify revenue as net or gross. A new `revenue_basis` (`net` by default, or `gross` for Shopify's gross sales, before discounts and returns) applies to whole-store revenue and every rate built on it, such as AOV and ROAS. New catalog inputs `gross_sales`, `discounts` and `returns` are signed as Shopify reports them, so gross + discounts + returns = net.
- bd9baba: `POST /v1/query` takes `targets: true` and returns the targets set for the asked metrics on the brand's engagements and efforts that run during the asked days, with every value in force then. What an API key may see is fixed when it's made: shared targets only by default, so its answers never carry internal ones; a key made for internal use also gets internal targets (ADR 0011).

## 0.3.0

### Minor Changes

- fa4a754: Generate the OpenAPI 3.1 document from the Zod schemas (`openApiDocument`, `pnpm openapi`), commit it as `docs/openapi.json`, and serve it at `GET /v1/openapi.json`. Request fields now carry descriptions.
- e50eb96: Queries now stop where the syncs feeding them have synced through: `complete_through` is the earlier of yesterday in the client's zone and the oldest `sync_state.complete_through` among the enabled, in-report streams that land the tables the query reads. Each stream that holds a query back is a new `sync_behind` warning.
- 61adaa6: Serve `POST /v1/query`, authenticated by an API key. A client-scoped key can only name its own client. Every error comes back as an `ApiError` (new in `@backcast/core`) with a stable code: 400, 401, 403, 404, 413, 415 or 500. `QueryError` now says when a client wasn't found. See `docs/api.md`.
- f24f2d8: Add the query API's request and response schemas (`QueryRequest`, `QueryResponse`) in `@backcast/core`, and `runQuery` in `@backcast/semantic`, which answers a request in that shape. Values are decimal strings. `compare` adds `compare_rows` that line up with `rows`, period for period and day for day: each period moved back by the days reported, or to the same dates a year earlier. Their warnings come separately, in `compare_warnings`. The `/v1/query` route that serves it comes next.

## 0.2.0

No changes in this release.

## 0.1.0

### Minor Changes

- 0cdb166: Encrypt saved credentials with a data key per workspace, wrapped by BACKCAST_MASTER_KEY, and scrub credentials from logs. Self-hosters must set BACKCAST_MASTER_KEY (see docker/.env.example).
- 95c8bdd: Optional server error reporting to your own Sentry or GlitchTip: set SENTRY_DSN. Events are scrubbed of credentials and personal data before they are sent. Off by default.
- 9dcf9b1: Add a stale-data check: each stream is fresh, late, stale or never synced, from its last successful sync and the days it covered, and a client takes its worst stream.
