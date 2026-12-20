# HTTP request connector

Reads daily numbers from a JSON API a team configures itself (ADR 0027), into the same
`table_daily` rows the CSV and Google Sheets connectors send, so they land in `wh.custom_daily` as
`custom.` metrics. It only reads, on a schedule.

## Stream

| Stream        | Grain | Key | Measures                     |
| ------------- | ----- | --- | ---------------------------- |
| `table_daily` | day   | key | the configured metric fields |

The stream re-reads the last 30 days on every sync and backfills 365 days. Its zone is the
connection's account zone: the zone the team says the API reports days in.

## A connection

- **The login** holds named secrets (`token`, `api_key`, `username` and `password`, `client_id`
  and `client_secret`, ...) and the one origin (`https://host[:port]`) they may be sent to. Secrets
  are referenced from the request as `{{secret.<name>}}`; `{{secret.basic}}` is built from
  `username` and `password`, and `{{secret.access_token}}` is an OAuth2 client credentials token
  fetched from the login's token URL for each read and never stored.
- **The config** holds the request: method (GET, POST, PUT or PATCH), URL, headers, query
  parameters and a JSON or form body; `{{start}}` and `{{end}}` in one date format; days per
  request; pagination (page number, offset, cursor or next URL, from the body or the `Link`
  header); the path to the records; and the mapping, the CSV connector's `tableColumns` by field
  path, with an optional label per field.

Placeholders are read and filled in one pass with `indexOf`, never a regular expression; a value
put in is never read for placeholders again. A JSON body is filled inside its parsed string
values, never by text substitution.

## Safety

- Every request goes through `ctx.http`, whose egress guard connects only to public addresses or
  ones a self-hoster lists in `BACKCAST_EGRESS_ALLOW` (ADR 0040). On top, the URL must be https
  with no login in it, GET follows at most five redirects on the same origin, and other methods
  follow none.
- Secrets resolve only for a request to the login's origin. A redirect, next page or connection
  elsewhere is refused rather than sent without them.
- Logs carry a request's method, host and path, never its query, headers or body. A redactor
  replaces every appearance of the login's secrets, raw, percent-encoded and JSON-escaped, in
  errors, test-request results and every row a sync lands.
- Limits: 10 MB per response (refused while streaming), 100 pages per request, 500 requests and
  200 MB and 100,000 rows per window, 500 fields and 10 levels per record, 30 seconds per request, three retries
  of 429, 408, 5xx and dropped connections before the runner's own retries.

## Tests

`test/fixtures/api.ts` is a made-up reporting API that answers each pagination mode behind a
bearer token, Basic auth or a client credentials token. Every value is computed from the date and
every address is `example.com`.
