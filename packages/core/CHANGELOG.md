# @backcast/core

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
