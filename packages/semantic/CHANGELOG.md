# @backcast/semantic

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
