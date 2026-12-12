# @backcast/core

## 0.13.0

### Minor Changes

- 19a46a5: A field's rule can match when any of its conditions is true, not only all of them, and can hold a group of conditions that combines its own way, such as "platform is Google Ads, and the name contains brand or search". Rules saved before keep matching as they did.
- 39043f7: Queries can group and filter by `geo.country` and `geo.region` (ADR 0031): GA4 metrics (all but leads) read from GA4's place re-cut, and Shopify orders, sales and AOV by each order's country and state or province. Other metrics answer null with `not_by_dimension`. Reports show a country by its name, and the report builder offers both as breakdowns.
- bf88b41: Queries can group and filter by a source's own breakdowns (ADR 0032): `web.channel_group`, `web.source` and `web.medium` (GA4's session channel group, source and medium) and `search.query` and `search.device` (Search Console's query and device). A binding declares the columns it has for each, and may name a re-cut it reads only for one: Search Console's query table, with its folded tail left out. A metric whose source lacks the dimension answers null with `not_by_dimension`, never 0. `BUILT_IN_DIMENSIONS` gains the five keys, and `ColumnDimension` names them. A breakdown by one of them that would answer more than `MAX_QUERY_ROWS` (100,000) rows, periods times groups, is refused; campaign and custom breakdowns are unchanged. The MCP server's tool descriptions list the new dimensions.
- a0f085a: A platform's day counts as the brand's day of the same date, with no warning on every chart (ADR 0028). The query API no longer returns `time_zone_mismatch`. Instead, the connections list says under a connection when its days are counted in another zone than the brand's, and the account picker marks those accounts at connect time, and a GA4 connection's row says how to change the property's zone. A new docs page, Time zones, explains which sources are exact (Shopify, HubSpot) and why ad and analytics platforms' days can't be moved.
- 65aaf1a: The worker checks GitHub's public releases once a day for a new Backcast version, sending nothing about the install, and emails workspace owners once about a security release newer than the one running, when email is set up. Set `BACKCAST_UPDATE_CHECK=off` to turn it off (migration 0058).

  Upgrade: none

### Patch Changes

- d57c9a2: Operate as (ADR 0030): a plugin can ask the core for a time-limited session as a workspace member, so a host's support staff, or an admin helping a colleague, see exactly what that member sees. Plugins get `core.sessions` (optional on `CoreServices`, so code that builds one still compiles) with `operateAs`, `endOperateAs` and `current`, and a new optional host service, `onOperateAs`, hears when each session starts and ends. The session opens from a one-use link valid for 2 minutes, lasts at most 30 minutes, never renews, needs https (except on localhost), and leaves the member's own sign-in alone. It's read only unless the plugin asks for `write`, and even then only a listed set of changes to a brand's setup and reports is allowed: members and roles, API keys, connection credentials, sharing, billing and adding brands, backfills, deletes and the member's own settings are refused on the server. Every page shows a banner that can't be closed, with End session, and the host's own links are hidden. Logs scrub a link's token from its path.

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
