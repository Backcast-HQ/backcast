# @backcast/reporting

## 0.24.0

### Patch Changes

- @backcast/core@0.24.0

## 0.23.0

### Patch Changes

- e3bccf7: A plugin can show every brand's Overview side by side. `core.query.portfolio`, and `portfolioRows`
  in `@backcast/semantic`, give a row per brand the member can see: its headline numbers, each naming
  its one source and equal to the brand's own page, its running targets with their pace, and what's
  missing for want of an exchange rate.
- Updated dependencies [eeb4712]
- Updated dependencies [e2dad9c]
- Updated dependencies [8bb504e]
- Updated dependencies [cad34a6]
  - @backcast/core@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [bae0c6b]
  - @backcast/core@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [e4dd7c0]
  - @backcast/core@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [00f5887]
- Updated dependencies [de98539]
- Updated dependencies [9c0909d]
- Updated dependencies [bcb7bac]
- Updated dependencies [168a968]
- Updated dependencies [0e8b646]
  - @backcast/core@0.20.0

## 0.19.0

### Minor Changes

- 144cb22: Timeline flags (ADR 0053), part one: a brand's notes. A new table, `brand_notes` (migration 0108),
  holds text pinned to a day or a run of days, for the whole brand or one connection or campaign,
  with a change log of every edit and delete. Notes are internal unless marked shared.

  The query API answers timeline flags beside a time series: send `flags: true` (or the kinds you
  want) and the answer carries `flags`, by day: the brand's notes, posts published and efforts'
  starts and ends, from the sources the metrics read and never another source's. A key that sees
  shared targets only gets shared notes only. MCP's `query_metrics` and the assistant read them; the
  assistant may cite a note as context, and never says a flag caused a change.

  Creative launches come from each ad's days with impressions: an ad's first day is a "creative
  launched" flag, several in one ad set on one day one "creative refresh" flag listing them, and its
  last day, once 7 days with none follow, a "creative stopped" flag. A new metric, **Ads launched**,
  counts ads by their first day with impressions, by platform, campaign, ad set or ad.

  Campaign changes land in a new warehouse table, `wh.ad_change_events` (migration 0109), and become
  flags on charts of their platform: Google Ads reads the account's change history (the last 30
  days) and Meta Ads the ad account's activity log, each change with what changed and its old and
  new values where the platform gives them, never who made it. TikTok Ads, which has no change
  history the connector can read, stores each campaign's and ad group's status, daily budget and bid
  type every day in `wh.ad_settings_snapshot`, and a change from one day to the next is flagged "on
  or before" the day it was seen. Meta does the same while its login can't read the activity log,
  and the query API says so with a `change_log_unavailable` warning.

  Every chart over time now shows a row of flags under its axis: a dot on each day with flags, one
  marker with a count for several, which lists them when tapped. **Flags shown** picks the kinds, and
  notes and campaign changes show by default everywhere, creative launches and posts on charts of ad
  metrics and on Social posts. A new **Notes** page lists a brand's notes, and a note can be added
  from any chart. The assistant and MCP clients can draft a note, which is saved only when someone
  adds it. "Include internal targets" on a report is now "Include internal targets and notes".

  Two new field templates sort the paid side by ad set and ad: **Creative type** (UGC, video, static)
  and **Ad set funnel stage** (prospecting, retargeting), from their names and the ad's format. The
  assistant can suggest ad sets' categories as a lookup draft on the ad set, saved only when someone
  accepts it.

  Upgrade: none.

### Patch Changes

- Updated dependencies [071f0ff]
- Updated dependencies [85a4e65]
- Updated dependencies [44c3fd2]
- Updated dependencies [c5d13dc]
- Updated dependencies [dd29922]
- Updated dependencies [144cb22]
  - @backcast/core@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [60c7108]
- Updated dependencies [3e0ffbc]
- Updated dependencies [4879815]
- Updated dependencies [0bf0c5e]
- Updated dependencies [38abddd]
- Updated dependencies [62347bf]
- Updated dependencies [78d80a9]
- Updated dependencies [d5410a8]
- Updated dependencies [86636bc]
- Updated dependencies [a81f95d]
- Updated dependencies [036e1da]
- Updated dependencies [76e92f4]
- Updated dependencies [afe3d8d]
  - @backcast/core@0.18.0

## 0.17.0

### Minor Changes

- a498410: Blends become custom metrics (ADR 0045). Migration 0093 copies each blend into a custom metric of the same key and name, across its sources (`metric.<key>`): a sum adds its parts, a ratio divides its sums times its multiplier, a calculated blend keeps its steps. Saved reports, report versions and templates, targets and custom metrics that read `blend.<key>` are rewritten to `metric.<key>`, and the blend tables go. The Blends section of the Fields page, the blend mark, a blend's parts under its number and beside it in CSV files, `blend.` keys, `meta.blends`, the rows' `parts`, MCP's `blends` and a target's `blend`, and the assistant's "blend not named" check are gone. A target on efforts across platforms still shows each platform's part, with no blend mark. Removed exports: the blend schemas of `@backcast/core` (`Blend`, `BlendDefinition`, `isBlendKey`, `QueryBlend`, `ToolBlend` and the rest), the blend helpers of `@backcast/db`, and `checkBlend`, `checkBlendDefinition` and `queryBlendedMetrics` of `@backcast/semantic`.

  Upgrade: blends are custom metrics now, asked for as `metric.<key>` instead of `blend.<key>`. Saved reports, targets and templates are rewritten for you; change saved API calls, MCP prompts and dashboards outside Backcast that ask for `blend.` keys or read `meta.blends` or `parts`. A blend's change log becomes one entry, as it stands. Back up before you upgrade: the down migration brings the blend tables back empty.

- f5aee50: No move to sources and no blend offers (ADR 0045). Backcast no longer rewrites saved reports, templates, Dashboards and targets to sources (neither as the web app starts nor when a report is opened, restored or made from a template), and offers no ready-made blends: none at brand setup, on the Overview, on the Fields page or in place of a total. Migration 0092 drops the offers and the record of brands moved. A module that still names a metric without its source says "Pick a metric", naming it. A target's change log and Backcast's own history entries stay. Removed: `offerReadyMadeBlends`, `BLEND_TEMPLATES` and the other ready-made blend exports of `@backcast/semantic`, the offer helpers of `@backcast/db`, `pointTargetsAt` and `linkProviders` of `@backcast/goals`, and `migrateDefinition` and the rest of `@backcast/reporting`'s migrate module.

  Upgrade: nothing moves saved reports, targets or templates to sources any more. A module or target still on a metric without its source (`spend`) shows "Pick a metric" or isn't measured (`source_required`) until someone picks the metric on its source, or a custom metric your team builds over several sources. Open blend offers are dropped.

### Patch Changes

- b2947a5: A custom metric may read any sources your team picks (ADR 0045). The builder saves a custom metric whatever it reads: one of one source is still asked for as `metric.<key>@<source>`, and one of several as `metric.<key>`, with no source. There's no "it will be a blend" notice or **Save blend** button any more. In the query API, `meta.metrics` gives each custom metric's `source` (null across sources) and `sources`, every source it reads; one that adds more than one ad platform's own conversions carries `attribution_overlap`. Targets can be set on one. The demo's **Paid cost per order** is now a custom metric.
- Updated dependencies [a498410]
- Updated dependencies [b2947a5]
- Updated dependencies [575739c]
- Updated dependencies [484b533]
- Updated dependencies [31cad81]
- Updated dependencies [f5aee50]
- Updated dependencies [bcae581]
- Updated dependencies [a4eaa1d]
- Updated dependencies [6955e12]
  - @backcast/core@0.17.0

## 0.16.0

### Minor Changes

- 317831c: Custom metrics in reports, files, MCP and the assistant (ADR 0044, Stack B step 5), behind `BACKCAST_CUSTOM_METRICS` with `BACKCAST_SOURCED_METRICS`: a report module takes `metric.<key>@<source>` beside sourced keys and blends, the picker lists the brand's custom metrics under **Custom metrics**, and each is named, formatted and exported like a connector's metric ("Brand spend · Google Ads", "Brand spend (Google Ads)"). MCP's `list_metrics` gives them as `team_metrics`, `query_metrics` takes their keys, and the assistant states one as the team's metric with its source.

  Upgrade: none

### Patch Changes

- Updated dependencies [5982125]
- Updated dependencies [9101414]
- Updated dependencies [0418167]
- Updated dependencies [317831c]
- Updated dependencies [bf21b27]
- Updated dependencies [db9771f]
- Updated dependencies [fcb2fa8]
- Updated dependencies [f8b577a]
- Updated dependencies [11a12c6]
- Updated dependencies [b2e0378]
- Updated dependencies [674251d]
- Updated dependencies [a09cf1f]
- Updated dependencies [311269b]
- Updated dependencies [e913b61]
- Updated dependencies [2b68136]
- Updated dependencies [d5feecf]
- Updated dependencies [1d2db8d]
- Updated dependencies [0c8c3e0]
  - @backcast/core@0.16.0

## 0.15.0

### Minor Changes

- 41ecdb0: Reports read sources and blends (ADR 0042, step 6), behind `BACKCAST_SOURCED_METRICS`: a module takes metrics with their source (`spend@meta-ads`) and a team's blends, each labeled with its source ("Spend · Meta Ads"), and a blend is marked **Blend** with its parts one step away. The builder lists metrics by source, then blends; a CSV names each source and puts a blend's parts beside it. A blend a report reads can't be deleted, only archived.
- a120052: Saved reports move to sources (ADR 0042, step 9), behind `BACKCAST_SOURCED_METRICS`. When the app starts with it on, each brand's reports are moved once, as Backcast: a metric that read one source now names it, and one that added several shows them side by side with the blend that would add them back up offered in its place, the old total beside it. Accepting the blend puts it where the metric was; declining keeps the sources side by side. A Dashboard nobody edited follows the brand's sources.
- 124b783: The Overview and the starters read the brand's sources (ADR 0042, step 6), behind `BACKCAST_SOURCED_METRICS`: one-source numbers as before, a key number and a campaigns table per platform where there are several, and the ready-made blends offered on the Overview, each with its parts, until the team accepts one. A Dashboard nobody edited follows the sources the brand gains and the blends it accepts.

### Patch Changes

- Updated dependencies [430dba1]
- Updated dependencies [138c7df]
- Updated dependencies [d3c94f6]
- Updated dependencies [4b7d7ba]
- Updated dependencies [1b9ca86]
- Updated dependencies [41ecdb0]
- Updated dependencies [7e4f378]
- Updated dependencies [b07f5cb]
- Updated dependencies [2a2f340]
  - @backcast/core@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [406d3f1]
- Updated dependencies [7c30bcb]
  - @backcast/core@0.14.0

## 0.13.0

### Minor Changes

- 1993eb6: A brand's Overview shows its Dashboard: a saved report made from the new Dashboard starter and published the first time anyone opens the brand (migration 0056). Edit opens it in the report builder. The Reports list pins it first with a badge, it can't be deleted, and resetting it to the starter puts the starter back into its draft.

  The Overview's dates are the Dashboard's controls, so an old Overview link with a range, comparison or metric opens on the Dashboard's defaults. The assistant reads the period from the Dashboard too.

  When a brand's kind of business changes, its Dashboard follows if nobody has edited it: it's reset to the new kind's starter and published. If it was edited, Settings asks whether to keep it or reset it, says what a reset replaces, and keeps the old one in History.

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

- 480d422: A report's bars by platform, campaign or a field can show up to four metrics in one unit, side by side or stacked, across or as upright columns, and a breakdown can draw as a pie with each slice's share written on it.
- eeddd9c: Reports have a column module: modules stack inside its width, beside the rest of the page, with an optional rule along its left edge.
- 1479048: A report chart can be a combo: two to four metrics over time on one chart, some as bars and some as lines, like spend as bars with ROAS as a line. Metrics in one unit share an axis and a second unit gets the right axis, never more than two. Its colors come from the brand's chart palette, in light and dark.
- 265d003: A report can show a scorecard: one metric on its own tile, with its change, the days it covers, and optionally its trend line and target. Give each its width to lay out a block of headline numbers.
- 6929e9d: A report table can sort by any column, shade its cells by value, show the change in its own column as a percent or a difference, rename its columns, and write each metric short or with set decimals.

### Patch Changes

- Updated dependencies [1993eb6]
- Updated dependencies [1993eb6]
- Updated dependencies [19a46a5]
- Updated dependencies [f27bdb0]
- Updated dependencies [c272583]
- Updated dependencies [bf88b41]
- Updated dependencies [d57c9a2]
- Updated dependencies [a0f085a]
- Updated dependencies [8e5fac0]
- Updated dependencies [ddad6d3]
- Updated dependencies [a57657c]
- Updated dependencies [c277224]
- Updated dependencies [65aaf1a]
- Updated dependencies [1993eb6]
  - @backcast/core@0.13.0

## 0.12.0

### Minor Changes

- 08a9c0a: A report module can carry a subtitle: one muted line under its title, such as where its numbers come from. A text module with only a heading and a subtitle starts a section, such as "Paid media" over "Google Ads and Meta Ads". The subtitle is optional, trimmed, and at most 160 characters.
- 979225d: A chart by a breakdown can be drawn as a donut of each value's share of the whole, with a legend of values and shares; up to six slices, the rest summed as Other. Only for a metric that adds up; a rate draws as bars. Adds `donut` to `CHART_KINDS`, with `OVER_TIME_KINDS` and `MAX_DONUT_SLICES`.
- 95e3dad: A chart can be a funnel: two to four metrics as steps, each with its total for the days and its share of the step before (a ratio of the totals, only between counts). Adds `funnel` to `CHART_KINDS`; a funnel compiles to one total request.
- 5238ea2: Report modules sit on a 12-column grid, with three new widths: two thirds, a quarter and a sixth, so up to six key numbers or small cards share a row on a wide screen. On a tablet a quarter is half the row and a sixth a third; on a phone every module is still full width. Reports saved with full, half or third widths look as before.
- d9071e3: A saved report's module can be one to four rows tall on a wide screen, so shorter modules sit beside it; a tall chart over time grows to fill its rows.
- dbfe811: A table by a breakdown can be a pivot: a column per day, week or month and one for each row's total, for one metric, with each period's total in the totals row. Adds `columns` to the table module and the `cells` and `column_totals` query roles; a pivot is never compared. Its CSV has the same grid.

### Patch Changes

- @backcast/core@0.12.0

## 0.11.0

### Minor Changes

- b874c5b: A Monthly report starter: the headline numbers against the month before and a year before, targets, and the first by day. The monthly report page gets **Save as a report** when the report builder is on, making a saved report from it set to that month.
- f427b9b: Starter templates for saved reports: Summary, Site traffic, Paid media, Organic search, Email, Store sales and Leads, written per brand type. New report starts from all the starters that suit the brand, one starter, or blank, and Add tab can start a tab from a starter.
- b861f6e: Migration 0047: a report can remember the host template it was made from and be locked to it. A locked report takes only name and starting-value changes on every save, publish, discard and restore, and `detachReport` ends that for good. Nothing sets these columns yet.
- 67a5f7f: A report made from an unlocked template says when the template has a new version: Review changes lists what it would change, Use it puts it in the draft (keeping the report's starting values unless you choose the template's), and Keep mine leaves the draft. History names template updates and removed members.

### Patch Changes

- c0f1c0d: The Monthly report starter says what it compares with now that whole months compare with the calendar month before: "the month before", not "the period before".
- Updated dependencies [aa44345]
- Updated dependencies [0605047]
- Updated dependencies [349b9f0]
  - @backcast/core@0.11.0

## 0.10.0

### Minor Changes

- 2991a2e: Add saved reports' storage and definition format (ADR 0019): the `reports` table (migration 0035)
  with RLS and its `system_all` policy, helpers that check a definition before saving it and refuse
  a save that lost a race, and in `@backcast/reporting` the versioned definition schema, the
  report's own controls (a date range, a comparison and filters on any dimension, each with a
  default and an interactive flag, and the URL parser that keeps only a viewer's picks for
  interactive ones), report date ranges, and the compiler that turns each module into query API
  requests. `@backcast/core` exports `MetricKey` and a browser-safe `@backcast/core/query` entry.
  Nothing in the app uses it yet.

### Patch Changes

- Updated dependencies [0fb38fc]
- Updated dependencies [a466234]
- Updated dependencies [eb9a340]
- Updated dependencies [24ac8c3]
- Updated dependencies [2991a2e]
  - @backcast/core@0.10.0

## 0.9.0

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
