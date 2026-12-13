# The query API

`POST /v1/query` answers catalog metrics for one brand (ADR 0009). The request and response
schemas are `QueryRequest` and `QueryResponse` in `@backcast/core`. Once `/v1` is published, it
only gets additive changes.

The OpenAPI 3.1 document is served at `GET /v1/openapi.json`, with no key needed, and kept in
the repo as `docs/openapi.json`. Both are generated from those schemas: after changing one, run
`pnpm openapi`. A test fails when the file and the schemas disagree.

## Authenticating

Send an API key as a bearer token:

```sh
curl https://<your-host>/v1/query \
  -H "Authorization: Bearer bck_<key id>_<secret>" \
  -H "Content-Type: application/json" \
  -d '{"brand_id":"…","metrics":["spend","roas"],"from":"2026-11-01","to":"2026-11-30","granularity":"total","compare":"previous_period"}'
```

Owners and admins make and revoke keys in the app, under "API keys" in the workspace's menu
(`/w/<slug>/settings/api-keys`). A key belongs to one workspace. It can be scoped to a single brand, and then it can query only
that brand. The whole key is shown once, when it's made, and only a hash of its secret is
stored. Revoking a key, or archiving the brand it's scoped to, stops it at once. A
workspace-wide key can still query an archived brand, so its history stays reachable.

Targets are internal (the team's own) or shared, for anyone the team reports to (ADR 0011,
0012). A key returns shared targets only by default. A key made for internal use also returns
internal targets: keep those keys away from anything people outside the team see. A key scoped to
one brand only ever returns shared targets.

## The request

| Field           | Required | Meaning                                                                                                                                                                                                                                                                           |
| --------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `brand_id`      | yes      | The brand to report on                                                                                                                                                                                                                                                            |
| `metrics`       | yes      | 1 to 50 catalog metric keys, each once                                                                                                                                                                                                                                            |
| `from`, `to`    | yes      | Inclusive days in the brand's reporting time zone, at most 1096 days, from 2000-01-01                                                                                                                                                                                             |
| `granularity`   | yes      | `day`, `week` (weeks start Monday), `month` or `total`                                                                                                                                                                                                                            |
| `revenue_scope` | no       | `whole_store` (default) or `attributed`                                                                                                                                                                                                                                           |
| `revenue_basis` | no       | `net` (default): net sales, after discounts with returns netted. `gross`: Shopify's gross sales, before discounts and returns. For whole-store revenue and every rate built on it. Rejected with `revenue_scope: attributed`, since an ad platform's value has no basis to choose |
| `compare`       | no       | `previous_period` or `previous_year`                                                                                                                                                                                                                                              |
| `targets`       | no       | `true` to also return the targets set for these metrics (see below)                                                                                                                                                                                                               |
| `group_by`      | no       | A custom dimension's key (ADR 0014): each period gets a row per value, with `dimensions: { <key>: value }`. Null is "(not set)", and comes last                                                                                                                                   |
| `filter`        | no       | `{ "dimension": <key>, "values": [...] }`: count only campaigns whose dimension has one of the values (`null` for none)                                                                                                                                                           |

Custom dimensions read campaigns, so `group_by` and `filter` split only metrics read per
campaign: spend, impressions, clicks and their rates. Others answer null with a
`not_by_dimension` warning. Rates are a ratio of sums within each group. A group with no rows on
a day its source reported is 0 that day. With `compare`, both `rows` and `compare_rows` list
every group either side has, so `compare_rows[i]` still matches `rows[i]`; a group one side
doesn't have is null there. An unknown or turned-off key is a 400.

## The response

- **`rows`:** one row per period. Values are decimal strings, never JSON numbers. A value is
  null where there's no data, or where a rate's denominator is zero.
- **`compare_rows`:** present when `compare` is set. `compare_rows[i]` compares with `rows[i]`.
  A range of whole calendar months compares with whole months (ADR 0009, amended); any other
  range with as many days.
- **`targets`:** present when `targets` is set. The targets for the asked metrics on the
  brand's active engagements and efforts (an effort in an archived engagement isn't active) that
  run during the asked days, set on the same revenue scope and basis as the query or on none. Each carries its
  rule, period, visibility, whether it's primary, what it's set on, and `values`: every value in
  force during those days, with `from` and an inclusive `through` (null while it's still in
  force). Values are decimal strings.
- **`meta`:** the `currency`, the `time_zone`, `complete_through`, `compare_range`, and
  `warnings` and `compare_warnings` for things like a metric that isn't bound yet, a missing
  exchange rate, a time-zone mismatch, or attributed purchases added up across ad platforms that
  each credit themselves (`attribution_overlap`, ADR 0016), or a custom metric summed over rows
  from more than one connection (`custom_metric_mixed_sources`, naming the metric and the
  connections: custom metrics have no unit yet, so their currencies or units may differ), or a
  count a platform rounds (`rounded_count`, naming the platforms: YouTube's subscriber count,
  ADR 0022).
- **`meta.custom_metrics`:** present when `metrics` names `custom.` keys (ADR 0015): each one, in
  the request's order, with the connections in reports that have loaded rows for it on any day
  (`id`, `name`, and the column's `header` there). An empty list means no sheet has that column.
- **`complete_through`** is the last day reported. It's never later than yesterday in the
  brand's zone, nor later than the oldest day that the syncs feeding the answer have made
  complete. A connection that's out of reports or disabled doesn't hold the brand back, and
  neither does one that has never finished a sync. Rows stop there, so a report never shows a
  day that's still filling in. Each stream that holds the answer back comes with a `sync_behind`
  warning naming the connection, the stream and how far it has synced.

## Errors

Every error is `{ "error": { "code", "message", "issues"? } }`:

| Status | `code`                   | When                                                                                   |
| ------ | ------------------------ | -------------------------------------------------------------------------------------- |
| 400    | `invalid_request`        | The body isn't JSON, fails the schema (`issues` says where) or names an unknown metric |
| 401    | `unauthorized`           | No key, or the key is unknown or revoked, or its brand is archived                     |
| 403    | `forbidden`              | A brand-scoped key named another brand                                                 |
| 404    | `not_found`              | The brand isn't in the key's workspace                                                 |
| 413    | `payload_too_large`      | The body is over 16 KB                                                                 |
| 415    | `unsupported_media_type` | The body isn't `application/json`                                                      |
| 500    | `internal`               | Something unexpected; details go to the server's logs only                             |

## The query log

Each query made with a valid key is logged in its workspace: the key, the brand named, the
metric keys and the optional fields set, the granularity and number of days, the status and error
code, the number of rows and how long it took. Never the values asked for or answered. Rows are
deleted after 30 days by a daily worker job, which needs `DATABASE_SYSTEM_URL`.
