# 0002. Warehouse layout, grain and restatement

- Status: Accepted
- Amended by: [0012](0012-brand-not-client.md): the client is a brand, and a target shown
  beyond the team is `shared`.
- Amended by: [0015](0015-custom-data.md): `wh.custom_daily` holds mapped sheet columns, one
  row per metric.
- Amended by: [0025](0025-data-retention.md): retention is optional, with no default; two
  settings drop whole monthly partitions of `raw`, and of `wh` with `agg`, past a limit. While one
  is set, `raw` and `wh` loads (Shopify's order loads included) touch only the months kept, and a
  `wh` load never clears a month `raw` can no longer refill. `agg` tables are
  range-partitioned by month like `wh`, so the same rule removes their old months.
- Date: 2026-12-07

## Context

The earlier in-house warehouse Backcast replaces was one unpartitioned `fact_daily` table keyed by source, date and a hash of the
dimensions, with dimensions and measures as JSONB. Restatement upserted a trailing window and then
deleted rows the platform no longer returned, guarded by a safety check (`isSweepSafe`) that refused
to delete more than half a window or anything after a zero-row fetch. Money was stored as JSON
numbers (floats) with no currency, and dates carried no time zone. That worked for one agency but
breaks Backcast's rules on exact money, currency conversion, tenancy and partitioning.

Restatement windows measured on that warehouse: Meta 28 days, Google Ads 30 (raised from 14 after real
late changes), Shopify 30, Klaviyo 60, GA4 7, Search Console 5 plus a 3-day lag, Google Sheets 90.

Its most frequent silent errors, found in reconciliation, came from the warehouse shape, not the
connectors: two grains of the same facts summed together (2x GA4 sessions, 2.4x
organic impressions), capped streams used as totals, measures that can't be built from days, and
a Shopify order model that came out about 10% off where Shopify's own sales model matched to the
cent.

## Decision

### Three schemas

- `raw`: connector output as landed, one JSONB payload per row in `raw.records` with
  `workspace_id`, `connection_id`, `stream`, `date`, `row_key` (the stream's key values),
  `group_key` (its `restateBy` value, if any), `run_id` and `landed_at`. Restated exactly like
  `wh`, so it always holds the latest version of each row. Kept so `wh` can be rebuilt without
  calling the platform again. Retention is optional and unset by default, which keeps everything
  (ADR 0025).
- `wh`: cleaned, typed facts and dimensions. One fact table per subject, not one generic table:
  for example `wh.ad_campaign_daily`, `wh.ad_conversion_action_daily`, `wh.shopify_sales`,
  `wh.shopify_orders`, `wh.web_sessions_daily`, `wh.search_device_daily`,
  `wh.search_query_daily`, `wh.email_campaign_daily`, `wh.email_flow_daily`. Dimensions that
  change slowly (campaigns, ad sets, products) are separate tables keyed by the platform's id.
- `agg`: rollups the dashboards read, such as per client, channel and day. Rebuilt for the affected
  dates after every restatement, never edited by hand.

Only `packages/warehouse` writes these schemas and only `packages/semantic` reads them. Both sit
behind a `WarehouseAdapter` interface (load, restate, rebuild rollups, run a compiled query) so the
Postgres implementation could later be joined by another engine without touching connectors or
the app.

### Grain, time zones and currency

- The canonical grain is the day. Weeks, months, quarters and years are computed at query time
  from days, never stored as a source of truth.
- Some measures can't be built from days: reach and unique users over a week aren't the sum of
  daily reach, and rank or follower snapshots aren't sums at all. A stream declares its period
  grain (`day`, `week`, `month` or `snapshot`). Non-daily facts are stored at the platform's own
  period (Meta weekly reach on Monday-aligned weeks) and are never summed across periods: a query
  returns such a value only where a result row covers exactly one stored row, and null with a
  warning otherwise.
- Every daily fact has `date` (the platform's reporting day) and `source_tz` (the IANA zone that
  day is in, such as the ad account's zone). Nothing converts a platform's day into another zone,
  because the platform has already summed it: it counts as the brand's day of the same date
  (ADR 0028).
- Shopify is the exception, because we have the timestamps. Money comes from Shopify's sales model,
  not from orders: `wh.shopify_sales` holds one row per sale line on each order's sales agreements,
  with `happened_at timestamptz` and a `report_date` computed in the client's reporting time zone,
  so a return lands on the day it happened. `wh.shopify_orders` holds one row per order for counts,
  with `processed_at` and its own `report_date`. Every order counts, canceled and refunded
  included; test orders don't. Fee, duty, gift card and tip lines are stored (each sale line keeps
  Shopify's line and action type) but count nowhere. Orders keep only a keyed hash of the customer
  id, for new versus returning customers. If a client changes its reporting zone, a job recomputes
  `report_date` and rebuilds `agg`.
- Amounts are `numeric(20, 6)` with a `currency char(3)` column. Google Ads micros are divided
  exactly in SQL or with a decimal library, never through a JS number.
- `wh` stores only what the platform reported: a measure maps to exactly one platform field.
  Composites (net sales, total sales) and every rate are computed after aggregation, from stored
  numerators and denominators (engaged sessions, not engagement rate; position times impressions,
  not average position). A wrong definition is then fixed at query time and history follows.
- Ad platforms land in `wh.ad_campaign_daily` (impressions, clicks, spend, and Google's own
  conversion totals where the platform has a single field for them) and its re-cut
  `wh.ad_conversion_action_daily` (conversions and value per action, keyed by the platform's
  stable action id, with the action's category in Google's ConversionActionCategory names, which
  Meta events are classified into). Campaign and action names live in `wh.ad_campaigns` and
  `wh.ad_conversion_actions`, so a rename applies to all history; facts can land before their
  names, so name lookups are left joins. Conversions may be negative on a day (retractions).
- GA4 lands in `wh.web_sessions_daily` by channel group, source and medium, with engaged
  sessions and engagement seconds rather than rates, and its re-cut `wh.web_key_event_daily`
  by event name, so key events are filtered by type. Search Console lands in
  `wh.search_device_daily` (the totals) and its capped re-cut `wh.search_query_daily` (the
  folded tail flagged `folded`), both with
  position times impressions so average position is a ratio of sums. Klaviyo lands in
  `wh.email_campaign_daily` and `wh.email_flow_daily`, which are disjoint and add up, with names in
  `wh.email_campaigns` and `wh.email_flows`. Both carry every Klaviyo channel (email, SMS,
  push) by `send_channel`, which email reports filter on. Counts are Klaviyo's totals, not its
  unique counts, because a person unique on two days is one person over both. Each row names its
  Klaviyo conversion metric.
- Conversion uses a daily FX table (`wh.fx_rates`: date, base, quote, rate `numeric(20, 10)`,
  filled for every calendar day, carrying the last published rate over weekends and holidays),
  applied per row on the row's date before summing. Ratios such as ROAS are computed after
  conversion, from summed numerators and denominators.

### Partitions and restatement

- `wh` and `raw` fact tables are range-partitioned by month on `date`, with partitions named
  `<table>_pYYYYMM`. `ensure_month_partitions(table, from, to)` creates any that are missing. It
  runs as the schema owner, takes only partitioned tables in `raw`, `wh` and `agg`, and only dates
  from 2000 to 13 months ahead. The loader calls it in a short transaction of its own before writing
  a window (a backfill reaches years back), and a system job keeps three months ahead. Partitions
  are created standalone and then attached, so other workspaces' loads and reads don't wait.
  Partitions get no grants, so `backcast_app` can't skip the parent's policy by naming one (ADR 0001).
- Each connector declares a restatement window per stream. The default is 60 days; a connector may
  declare longer (Google Sheets: 90 days) with a comment giving the evidence. Backfills use 12
  months.
- Restatement is delete-and-insert in one transaction for one connection, stream and date range:
  delete the rows in the window, insert the new rows, rebuild `agg` for those dates. Writes are
  idempotent by connection, stream and date, so a retried run produces the same result.
- Shopify restates by affected order, not only by date window: a return or edit changes a day
  outside any trailing window. The connector reads orders updated since the window start and
  created before its end, and the load replaces every sale line of each order it returns.
- Each stream may declare a reporting lag (Search Console: 3 days). Days newer than today minus
  the lag are incomplete and not reported.
- The earlier warehouse's safety check is kept: if a fetch returns zero rows, or fewer than half the rows the
  window held before, the transaction is not committed and the run is marked for review instead.
  A person or a later run decides.

### Re-cut, disjoint and capped streams

- Some streams are cuts of the same facts at a different grain: Search Console by query and by
  device, Google Ads by campaign and by conversion action, GA4 by channel and by geography. Others
  are disjoint and add up: Klaviyo campaigns and flows. Each stream declares which it is.
- The semantic layer binds each metric to exactly one totals table per provider, and uses a re-cut
  only when the query asks for a dimension only the re-cut has. It never sums a re-cut with its
  totals table. A re-cut's measures must be a subset of its totals table's.
- Capped streams (Search Console queries, top-N lists) fold their tail into an `(other)` row and
  are never used for totals; totals come from an uncapped stream.
- Two connections of one provider never de-duplicate each other: selection keys on the account,
  not the provider, so a multi-account or multi-location client sums all of them.

### Rebuilding from raw

Changing a stream's definition, or adding a measure to it, is a migration plus a replay of that
stream from `raw`. Old rows otherwise carry nothing for the new measure while looking complete.
The replay job exists before the first stream schema change.

### No rows means no data

A missing day is missing, not zero. The semantic layer returns null for a period with no rows and
reports only complete periods by default. Conversions are always filtered by type.

## Consequences

- Those lessons are encoded in the schema: re-cut bindings, period grains and the Shopify
  sales model each remove a class of silent error that was only caught in reconciliation before.
- Typed `wh` tables need a migration per new subject, which is more work than one JSONB table, but
  give exact money, real indexes and readable SQL.
- Partitioning and delete-and-insert make restatement cheap and keep partitions small. A query
  that crosses many months touches many partitions; `agg` covers the dashboard case.
- Currency conversion at query time means the FX table must be filled before reports are right.
  The FX job becomes part of milestone 1.
- RLS applies here too (ADR 0001). The warehouse helpers set the workspace like every other path.

## Settled at acceptance

- FX source: the worker fetches the ECB's daily reference rates (#60); self-hosters can turn
  that off with `BACKCAST_FX=off` and load their own.
- Retention (ADR 0025, December 10, 2026): no default for `raw`, `wh` or `agg`. `BACKCAST_RAW_RETENTION_MONTHS` and
  `BACKCAST_WH_RETENTION_MONTHS` are unset unless an install sets them, from 13 to 1200 months.
  Per-workspace retention for Cloud plans is left for a host service and not built.

## Open questions

These are follow-ups outside the decision; answering one tunes a setting or adds to the design
without changing what was decided.

- Shopify orders when the shop's time zone differs from the client's reporting zone: orders are
  bucketed into the reporting zone, so totals by day won't match Shopify's own reports there.
