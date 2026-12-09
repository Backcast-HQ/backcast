# 0015. Custom data: one long fact table for mapped sheet columns

- Status: Accepted
- Amends: [0002](0002-warehouse.md) (a new `wh` table) and
  [0009](0009-semantic-layer-and-query-api.md) (custom metrics beside the catalog's)
- Date: 2026-12-09

## Context

Google Sheets connections land rows in `raw` only (`table_daily`: a date, the mapped text columns
as `dimensions`, the mapped number columns as `measures`), so nothing a person keeps in a sheet
reaches a report. Agencies keep offline spend, events, call counts and hand-made targets in
sheets, and Signal reported them through a generic daily fact table. Every other `wh` table is
shaped for one platform's fields; a sheet's columns are whatever its owner typed in row 1, so a
sheet can't get a table of its own, and the catalog can't list its metrics in advance.

## Decision

- **The shared contract this changes**: the warehouse schemas gain `wh.custom_daily`, and the
  query API's metric keys gain a `custom.` form beside the catalog's. The connector SDK and the
  catalog itself don't change: custom metrics aren't catalog entries.
- **One long table**, `wh.custom_daily` (migration 0032): one row per connection, day, set of
  text values and mapped number column, with the value as an exact decimal. Its key is
  `(workspace_id, connection_id, date, dims_key, metric)`, where `dims_key` is the connector's
  `key` (the row's text values joined) and `metric` is the column's metric key. It carries the
  text values as `dimensions` (jsonb, column header to value), the column's header as `label`, and
  `source_tz`. Partitioned by month, RLS and grants like every `wh` table. A blank cell is no row:
  no data, not zero (ADR 0002).
- **The metric key** is `custom.` and the header lowercased, with every run of characters that
  aren't letters, marks or digits made one `_` and trimmed: `Spend ($)` is `custom.spend`,
  `Offline leads` is `custom.offline_leads`. A styled capital (ℝ, 𝐒) reads as its plain letter. A
  key is at most 64 characters: a longer one keeps 55 and adds `_` and a hash of the whole key, so
  two long headers that start alike stay two metrics. Two columns of one sheet are never added up
  as one: when two make the same key, each gets the key and `_` and a hash of its header, and a
  header that makes no key gets `column_` and its hash. That doesn't depend on column order (raw's
  jsonb doesn't keep it). A column added later that clashes with one already loaded moves that one
  to its hashed key: a mapping change syncs the sheet's whole history again, so every day moves, never two columns under one key. The same
  plain key in two of a brand's sheets is one metric, summed
  across them, as the catalog's inputs are summed across accounts.
- **The mapping** `sheets/table_daily → wh.custom_daily` lives in
  `packages/warehouse/src/mappings/sheets.ts`, like every other provider's. Restatement is the
  stream's own: the last 90 days, delete and insert.
- **The semantic layer** answers a `custom.<key>` metric beside the catalog's: a sum over days and
  over the brand's connections in reports, read through the same query path (complete periods,
  sync state, `inReports`). It has no currency and isn't converted: a sheet doesn't say what its
  numbers are in. It has no target direction and no label in the catalog: its label is the header.
  Rates between custom metrics are not offered yet.
- **The query API** accepts `custom.<key>` metric keys as well as catalog keys. That widens the
  request schema only, so it's an additive change to `/v1`. A custom key no sheet has answers null
  (no data) rather than an error, because a sheet can be connected after a saved query names its
  column, and its days are no data until one does.
- **A blank cell is no data**, also on a day the sheet has other columns filled: a long table's
  rows for one metric say nothing of another's, so a binding can pick the rows it reads at all
  (`Binding.rows`), not only the rows it sums.

## Consequences

- Sheet connections sync into `wh`; the worker has no raw-only providers left. Their streams get `complete
through`, and a custom metric's period holds back for a sheet that hasn't synced, as any stream
  does.
- Anything a later connector reads as free-form columns (CSV by URL) reuses the table and the
  metric keys.
- Dashboards can't pick custom metrics yet: they read the catalog. That's a UI change for later.
- A header renamed in the sheet is a new metric from the next sync; the old one's history goes on
  the next restatement of those days. Reconnecting with the same header keeps its history.

## Settled at acceptance

A maintainer accepted this ADR on December 9, 2026, with these answers to its open questions. The
parts marked follow-up are not built yet.

- **Same header, one metric.** Two of a brand's sheets with the same header stay one metric,
  summed across them, as decided above. Follow-up: show which sheets feed each custom metric, so a
  sum across sheets is never a surprise.
- **Units are deferred.** A custom metric can't say its unit (currency and which one, count,
  percent) yet. Until it can, a custom metric summed across more than one connection carries a
  warning, because their currencies or units may differ. Follow-up: that warning.
- **Targets on custom metrics come later.** The targets form reads the catalog.
