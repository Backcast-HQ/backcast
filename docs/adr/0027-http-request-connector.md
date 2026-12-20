# 0027. An HTTP request connector a team configures itself

- Status: Accepted (2026-12-18)
- Extends: [0015](0015-custom-data.md): a third source of custom data, landing in
  `wh.custom_daily` as sheets and CSV files do.
- Date: 2026-12-11

## Context

Teams report on tools Backcast has no connector for: a call-tracking service, a review site, an
affiliate network, a booking system, an in-house API. Today their only way in is to export to a
sheet or a CSV file at a URL (ADR 0015), which means a second tool, or a person, in between. n8n's
HTTP Request node is the model people know for "call any API": a method and URL, a choice of
authentication, query parameters, headers and a body, pagination, and the response turned into
items. It supports every method, about ten authentication types (basic, digest, header, query,
bearer, custom JSON, OAuth1, and OAuth2 with authorization code, client credentials and PKCE), form,
multipart, JSON, raw and binary bodies, pagination that either updates a parameter or follows a
next URL taken from the response, with a page limit and an interval between pages, and options for
timeouts, redirects, proxies and ignoring TLS errors. Backcast needs a small slice of that: it only
reads, on a schedule, and only daily numbers.

Signal had no generic API connector. Its closest piece is the same one Backcast already has: sheet
rows landed in one generic daily fact table, with a per-source override of the restatement
lookback.

What Backcast already has, and this design reuses:

- **The table path.** The CSV and Sheets connectors read a table into one stream, `table_daily`:
  a row per date and set of text values, with `dimensions` (header to text) and `measures` (header
  to exact decimal). `packages/connectors/csv/src/table.ts` holds the shared pieces: the config's
  columns (`dateColumn`, up to 20 `dimensions`, 1 to 50 `measures`, `dateOrder`,
  `decimalSeparator`), loose header matching, date and number reading, and summing two rows with
  the same date and text values. The warehouse mapping `sheetsTableDaily`
  (`packages/warehouse/src/mappings/sheets.ts`) turns each non-blank measure into one
  `wh.custom_daily` row (migration 0032) under the key `custom.<header slug>`; `csv.ts` reuses it
  with `provider: "csv"`. The semantic layer reads `wh.custom_daily` by connection, whatever the
  provider (`packages/semantic/src/custom.ts`). The connect wizard (`sheet-wizard.tsx`,
  `lib/table-preview.ts`, `lib/table-mapping.ts`) shows sampled columns and lets a person pick the
  date, text and number columns.
- **The egress guard.** CSV links are checked twice (`packages/connectors/csv/src/fetch.ts` and
  `egress.ts`): `refuseUrl` reads the URL as written (https only, no login in the URL, no private
  IP literal, no single-label or local-suffix host), and a guarded undici dispatcher checks every
  address the socket's own DNS lookup returns, so a name that rebinds can't reach anything else.
  Each redirect hop is checked again, at most five. `BACKCAST_CSV_ALLOW_PRIVATE=on` lifts the
  address checks. The pieces are built for CSV: the guarded fetch sends no body, the policy and
  the shared dispatcher read the CSV setting, `guardedGet` only GETs and follows redirects to other
  origins (dropping `Authorization`), and only some of it is exported. The AI provider base URL
  (ADR 0024, `packages/ai/src/egress.ts`) reuses the exported `guardedDispatcher` with its own
  policy and writes its own request and redirect loop (`aiFetch`): private addresses allowed unless
  `BACKCAST_AI_PRIVATE_URLS=off`, cloud metadata addresses (`isMetadataAddress`) refused always,
  checked on an IP written in the URL as well as in the lookup.
- **Credentials.** Connector secrets are sealed per login with the workspace's data key (ADR 0006,
  0010). The vault returns a `Secret` that logs as `[redacted]`, but a connector receives its
  credentials as plain values, so keeping them out of logs is the connector's job; `createLogger`'s
  scrubber catches the usual names (authorization, token, password) and nothing else. The CSV login binds its `Authorization` value to one origin, so whoever picks a saved
  login can't send its header to a host of their own.
- **Sync rules.** The SDK runner makes up to five attempts on `TransientError` and
  `RateLimitedError`, with backoff (or the platform's `Retry-After`), holds a window write that would drop more than
  half its rows (`checkRestatement`), and rejects rows dated outside the window and two rows with
  the same key on one day (`assertUniqueKeys`, stored as `bad_data`). Failures are
  stored as a fixed code (migration 0031), never the message, and open a connection alert
  episode that emails owners and admins (migration 0030). Only owners and admins manage
  connections (`canManageConnections`).

## Decision

Build a core connector, `http` ("HTTP request"), that reads JSON from an API a team configures
and lands its records in `wh.custom_daily` exactly as CSV and Sheets do. It changes no shared
contract: it is a connector on SDK version 1 with one `table_daily` stream, its rows are the
`tableRow` shape the CSV and Sheets streams already send, and its warehouse mapping is the
existing `sheetsTableDaily` with `provider: "http"`, as `csv.ts` does. The catalog is untouched:
its metrics are `custom.` keys (ADR 0015).

### What a connection is

A **login** holds named secrets and the one origin they may go to; the **connection's config**
holds the request, which every member who sees the connection can read. Every API wants its
request shaped differently, so the request is free-form, and secrets are kept out of it by
reference.

### Scope of v1

- **Methods: GET, POST, PUT and PATCH.** POST is common for reporting APIs that take the date range
  and filters in a body (GraphQL among them), and a few read with PUT or PATCH. Backcast only reads,
  so the method is the API's convention. Backcast can't check what a request does at the other end,
  so the method is trusted to the owner or admin who sets it, and the form warns that a request
  which changes data will change it on every sync. No DELETE, and the method-override headers that
  would route around that are refused (below).
- **The request**, all in the config:
  - the URL (https, no login in it);
  - **any number of headers**, as name and value pairs;
  - **any number of query parameters**, as name and value pairs, added to any in the URL; a name
    may repeat;
  - **a body**: none, **JSON** (typed as raw JSON text, which must parse), or **form-urlencoded**
    (name and value pairs). The `Content-Type` follows the choice unless a header sets it. GET has no
    body. Multipart, binary and other raw bodies are out.
- **Secrets are referenced, never typed into the request.** A login holds one or more named
  secrets (`api_key`, `token`, `password`), sealed with the workspace's key (ADR 0006, 0010),
  write-only: the form shows each name and that it is set, never its value. A header value, query
  value or body value refers to one as `{{secret.api_key}}`, alone or inside text
  (`Token {{secret.token}}`). Secrets may not appear in the URL itself (scheme, host, path), which
  is shown and logged; a key that goes in the query string is a query parameter. Placeholders were
  chosen over a "this value is secret" checkbox on each pair because the config stays readable by
  members with no secret in it at all, one secret can serve several places (a header and a body
  field), and the connector knows exactly which values to redact, since they are the login's. A
  reference to a secret the login lacks fails the save and the test request. Any connection on a
  login may use any of that login's secrets, in any header, query or body value: a secret is tied
  to its origin, not to the one place it was made for. That is intended (a login is what a team
  shares to reach an API), and it is why synced rows are redacted too (Security).

  Every login with a secret names the origin (`https://host[:port]`) its secrets may be sent to, as
  the CSV login does. Secrets are resolved only for a request to that origin: a request, page or
  redirect anywhere else is refused rather than sent without them, and a connection whose URL isn't
  on its login's origin is refused when it is saved.

- **Auth presets** stay, as conveniences that write ordinary entries the person can see and edit:
  - **bearer**: a `token` secret and `Authorization: Bearer {{secret.token}}`;
  - **basic**: a `username` secret, a `password` secret that may be empty, and an
    `Authorization: {{secret.basic}}` header, the one derived reference, which the connector builds
    as `Basic` and the base64 of `username:password`;
  - **API key**: an `api_key` secret and a header or query parameter of the name the API uses.

  None is required: any scheme that is a header, query or body value works by hand.

  **OAuth2 client credentials** is in, as the last PR of the stack: a token URL (whose origin the
  login names too, since token hosts are often separate, such as `auth.` beside `api.`; guarded
  like any request), client id and secret held as login secrets, optional scope,
  the client sent as basic auth or in the body, and the access token referenced as
  `{{secret.access_token}}`. The token lives in the worker's memory for one run and is never
  stored. **OAuth2 authorization code** is later: it needs a redirect page and per-provider
  consent, and a refresh token to store and rotate, which is a flow of its own per API. Digest,
  OAuth1, request signing (HMAC over the request) and client certificates are out.

- **Headers a person can't set.** The connector owns `Host`, `Content-Length`, `Transfer-Encoding`,
  `Connection`, `Keep-Alive`, `TE`, `Trailer`, `Upgrade`, `Expect`, `Proxy-Authorization`,
  `Proxy-Connection`, any `Proxy-*`, any header that `Connection` names, the `:`-prefixed
  pseudo-headers, and the method overrides `X-HTTP-Method-Override`, `X-HTTP-Method` and
  `X-Method-Override`. A config naming one is refused when saved. Header names must be RFC 9110 tokens
  and values visible ASCII and spaces (as the CSV login's header is), so no CR or LF can split a
  request. At most 30 headers, 50 query parameters, 8 KB of header values and a 1 MB body.
- **Date range in the request.** `{{start}}` and `{{end}}`, the first and last day of the window
  being read, work in the URL, any header value, any query value and the body. The config picks one
  date format for both: `YYYY-MM-DD` (default), `YYYYMMDD`, `MM/DD/YYYY`, `DD/MM/YYYY`, an ISO
  instant at the start of the day, Unix seconds or Unix milliseconds. Instants are the day's start
  in the connection's zone (below). A setting makes `{{end}}` exclusive (the day after the last),
  since APIs disagree. A setting caps **days per request** (1 to 31, default 31): the runner's window
  is split into requests of at most that many days. With 1, a record may take its date from the
  request instead of a field, for APIs that return totals for a range with no date in them. Each
  request's records are cut to that request's own days before anything is summed, so an API that
  pads its range can't return a day to two requests and have it counted twice or fail the
  window's unique-key check.
- **How placeholders are filled.** In the URL path, query and form values they are
  percent-encoded. In a JSON body they are replaced inside string values after parsing, never by
  text substitution over the raw text, so a value can't break out of its string; a string that is
  exactly one placeholder with a Unix format becomes a JSON number. In headers they are inserted
  as is and the result is checked again for CR, LF and non-ASCII. The only placeholders are
  `{{start}}`, `{{end}}`, `{{secret.<name>}}` and the pagination ones below; anything else in
  double braces is refused on save. Filling is one pass over the configured text: a value put in
  (a date, a cursor or next URL from the response, a secret) is never read again for placeholders,
  so a response can't smuggle in a `{{secret.…}}` reference. No expressions.
- **Pagination**, one mode per connection:
  - none;
  - **page number**: a parameter name and the first page (0 or 1);
  - **offset**: an offset parameter, and a limit parameter with its value;
  - **cursor**: a path to the cursor in the response, and the parameter it goes back in;
  - **next URL**: a path to the next URL in the response, or the `Link` header's `rel="next"`.

  Page, offset and cursor values go in a named query parameter, a header, or the body through
  `{{page}}`, `{{offset}}` and `{{cursor}}`. Paging stops on an empty page, a page shorter than the
  limit (offset mode), or a missing or empty cursor or next URL. A cursor or next URL seen twice in
  one window is an error, not an endless loop. A next URL must be on the first request's origin.

- **Where the records are**: a path to the array of records in the JSON response, such as
  `data.rows` or `results[0].items`; empty when the response is the array. A dotted path with
  numeric indexes, walked over the parsed value, never evaluated: no wildcards, filters or
  JSONPath expressions. A response where the path doesn't lead to an array is an error, so an
  error body with status 200 can't read as "no records". An empty array is no records.
- **Mapping fields.** Each record is flattened to a row of dotted field paths (`metrics.spend`);
  arrays inside a record aren't mapped. The rows then go through the same pieces as a CSV file:
  the first page's field paths are the header, and the person picks the date field, the text
  fields (dimensions) and the number fields (metrics) in the same wizard and the same
  `tableColumns` config, with the same limits. The config adds one thing CSV lacks: an optional
  label per mapped field. The connector renames each field to its label before the table reader
  runs, so the label is the header the warehouse mapping sees, and the key is `custom.` and the
  label's slug (`Spend` rather than `metrics.spend`).
  JSON numbers are read from their source text (`JSON.parse`'s reviver `context.source`), so
  `0.1` stays `0.1` and large values keep every digit; numbers sent as strings are read like a
  CSV cell, with the config's decimal separator. Dates in a field may be any format the table
  reader takes, plus ISO instants and Unix seconds or milliseconds, which are bucketed into the
  connection's zone. Two records with the same date and text values are summed, as two CSV rows
  are. Records dated outside the window are left out, since many APIs pad their ranges; the table
  reader drops them silently today, so counting them for the log and the test request is new code
  in the connector.

### Grain and restatement

- **Daily rows.** The stream's grain is `day` and its zone `account`. When connecting, the team
  picks the zone the API reports days in, defaulting to the brand's reporting zone, and it is
  recorded as the connection's account zone, as CSV and Sheets connections record the brand's. Each
  row keeps that zone in `source_tz` (ADR 0002); a zone other than the brand's is shown on the
  connection, like an ad account's own zone.
- **Restatement window: 30 days, backfill 365 days**, fixed in the stream definition. 30 days
  covers the late conversions and corrections most APIs make; 90, as sheets use, would triple the
  requests every sync for numbers a machine wrote. An optional **earliest date** in the config skips
  requests for days before the API has data. A per-connection restatement window or backfill
  length is not offered: the SDK takes both from the stream definition, so it would be a contract
  change (open questions).
- **A day with no records is no data**: no rows, never zeros. A record whose metric field is
  missing, null or blank adds no row for that metric. Because loads delete and insert over the
  window, a day that had rows and now has none loses them on the next sync, as with every
  connector; the runner's restatement check holds a write that drops more than half the window's
  rows, so an API that suddenly answers nothing doesn't wipe a month.

### Security

- **SSRF.** Every request of every method, every page and every redirect goes through the CSV
  package's guarded dispatcher, which checks each address the socket's own lookup returns, never
  the platform's `fetch`. The policy is
  `!isMetadataAddress(a) && (allowPrivate || isPublicAddress(a))`, where `allowPrivate` is a new
  self-hoster setting, `BACKCAST_HTTP_ALLOW_PRIVATE=on` (off by default; its own setting, so opening
  CSV links or AI base URLs to the local network doesn't open this). The same policy is applied to
  an IP written in the URL, which the lookup never sees, and the host is checked as `refuseUrl`
  does (https only in v1, no login in the URL, no single-label or local-suffix host unless private
  addresses are allowed). Metadata addresses are refused in both modes: some, such as Azure's
  WireServer (168.63.129.16), are public addresses that `isPublicAddress` lets through, a gap the
  CSV connector has today and the first PR closes. The connector writes its own request and
  redirect loop, as `aiFetch` does, because `guardedGet` only GETs and follows redirects to other
  origins. A refused address reaches the connector inside undici's error `cause`; the connector
  finds it with `privateAddressIn` and throws `PermanentError`, so it isn't retried as a network
  failure.
- **Redirects.** GET follows at most five, **same origin only**, each hop checked as above; a
  redirect to another origin is an error naming neither URL's query. POST, PUT and PATCH follow
  none. Ignoring TLS errors and proxies are not options.
- **Free-form headers and SSRF.** Headers can't move a request: the destination is the URL alone,
  checked by the guard, and `Host` and the proxy headers are the connector's, so a header can't
  point the request at another virtual host on a shared address or through a proxy. Headers such as
  `X-Forwarded-For` or `X-Forwarded-Host` are allowed: they reach only the public host the guard
  already let through, which an attacker could send them to from anywhere. With
  `BACKCAST_HTTP_ALLOW_PRIVATE=on`, an internal service that trusts such headers is reachable by
  design; the self-hosting docs say so beside the setting.
- **Backcast's address is shared.** On Cloud, every workspace's requests leave from the same
  addresses, so an API that trusts callers by IP address would trust every workspace's admins
  alike. The docs say never to allowlist Backcast's addresses as the only check on an API.
- **Credentials** are sealed on the login (ADR 0006, 0010), resolved only for the login's origin,
  never logged and never returned to the browser; changing the login's origin needs its secrets
  typed again. Free-form headers, query values and bodies mean a secret can sit anywhere, and
  `createLogger` only knows the usual names, so the connector never logs or stores a header value,
  query string or body at all: a request is logged as its method, origin and path, and errors carry
  the status and origin only. On top of that, a redactor replaces with `[redacted]` every
  appearance of the login's secrets and of the values derived from them (the whole
  `{{secret.basic}}` value and its `username:password` text, an OAuth access token), each raw,
  percent-encoded and JSON-escaped. It runs over every message the connector logs or throws, every
  test-request result, and **every row a sync lands**: an endpoint on the API's origin that echoes
  its input (a search, an error quoting a bad parameter) would otherwise put a secret into a
  dimension value or label that every member and the assistant can read. Rows it changed are
  counted in the log, and the test request warns. Values not marked as secrets are visible to members by design: the
  form says to use a secret for anything that grants access.
- **Credentials minted by a request.** POST, PUT and PATCH let an owner or admin using another
  admin's login call endpoints that mint new credentials (a new key, a session token). Those aren't
  the login's known secrets, so they'd show unredacted in the test request and in synced rows.
  Accepted: owners and admins are trusted with logins.
- **Who.** Only owners and admins create, change or test an HTTP connection, the same rule as
  every connection, checked on the server.
- **Response text is data.** Field names and values become labels and dimension values; they are
  shown as text, never markup, written to CSV exports as text, never formulas (as report exports
  already do), and the assistant reads them as data, never instructions (ADR 0024).
  Nothing in a response is evaluated: the records path and field paths are walked, not run.

### Limits

- A response body over **10 MB** is refused while streaming, without buffering it.
- At most **100 pages** for each request, **500 requests** and **200 MB** of response bodies for
  each window the runner reads, **500 fields** per flattened record and nesting **10 levels** deep.
  The runner may read a window up to five times, so the worst case for one window is bounded by
  those caps times five, not by the API.
- Each request times out after **30 seconds**; the run's own signal still bounds the whole read.
- The connector declares one request at a time for each connection. The config may set a pause
  between requests (0 to 60 seconds) for APIs with a low limit.
- **Retries.** A 429, 408, 5xx, timeout or dropped connection is retried in the connector up to
  three times for that request, with exponential backoff and jitter, or the `Retry-After` the API
  sends, up to 60 seconds. After that the connector throws `RateLimitedError` or `TransientError`
  and the runner's own retry and backoff take over for the window.
- **Failures** use the existing errors and their fixed codes, so Health, the connections list and
  the alert emails need nothing new: a 401 with a secret is `ReauthRequiredError` (the login needs
  a new secret); a 401 without one, or a 403, is `AccessDeniedError`; 429, 408, 5xx and network
  failures are transient; any other 4xx, a body that isn't JSON, a records path that leads nowhere,
  a limit reached, a refused address or redirect is `PermanentError`. The message stays in the
  scrubbed log; the code is what's stored. A setup mistake (a refused address, a records path that
  leads nowhere) is stored as `platform_refused`, as for CSV, which reads as the API's fault; the
  test request says which it is (open questions). As with CSV, a 401 on a request that sent a secret
  marks the login for a new secret, which pauses every connection using that login.

### The test request

The wizard has a **Test request** button, for owners and admins, before anything is saved. It runs
the connector's own read code on the server, through the same guard, for one request over the last
7 complete days (or a range the person picks) and the first page only. It shows:

- the status, content type, size, the number of records found at the records path, and whether a
  next page was found;
- the first 20 records, flattened to field paths, each value cut to 200 characters;
- the mapped rows those records make: date, text values, and each metric's `custom.` key and value,
  with counts of records left out for no readable date, a date outside the range, or a number that
  doesn't read.

It never shows a secret. The request is shown as configured, with each `{{secret.<name>}}` left as
the reference, never filled in; response headers are not shown; and the redactor above replaces any
secret value, or value derived from one, that appears in the body or a field value (some APIs echo
the request, and next and self links can carry a key) before the preview leaves the server. Test requests count against a per-workspace limit (20 a minute), so the button can't be
used to probe hosts.

### Edition

Core, under AGPL. It is a connector the team runs themselves, against their own API and on their
own key: the AGENTS.md split puts "connectors you run yourself" in core, and PRO is about agency
presentation and many brands (white label, scheduled branded reports, portfolio rollups), not
about which data a team can bring in. A self-hoster with an API Backcast lacks should not need a
license to read it.

### Not covered

- **Writing to APIs**: never as a feature. PUT and PATCH are there for APIs that read with them,
  trusted to the admin who sets them (Scope); DELETE is not offered at all.
- **Webhooks in** (an API pushing to Backcast): later, as its own ADR. It needs a public endpoint,
  signatures and a record grain, none of which this needs.
- **Transforms beyond field mapping**: not in v1. Ratios already come from the semantic layer, so
  most expressions aren't needed. The first worth adding is a per-metric divisor for APIs that send
  money in minor units (cents); a general expression language is not, because it is a new surface
  for both bugs and injection.
- **GraphQL** as its own mode (a query editor, `pageInfo` cursors): later. A plain GraphQL query
  already works as a POST with a JSON body and cursor pagination.
- **XML and CSV responses**: later. A CSV at a URL is the CSV connector's; XML is rare in the APIs
  teams have asked about.
- Columnar responses (an array of dates beside arrays of values) and records keyed by date: later.
- Units and currency on custom metrics, and targets on them: as ADR 0015 left them.

### Rollout

Behind `BACKCAST_HTTP_CONNECTOR=on`, off by default: with it off, HTTP request doesn't appear in
the new-connection list, and only there. It stays in the app's provider list, from which the
worker's providers and the connections page's "can this sync" check are derived, and the worker
registers it either way, so connections made while the flag was on keep syncing and show as
healthy. A stack of small PRs, each with its tests:

1. `feat(connector-csv)`: move `isMetadataAddress` beside `isPublicAddress` in the CSV egress
   module and have the AI egress import it; export a guarded fetch that takes a method, a body and
   an address policy, and the replay check, for the HTTP connector; and refuse metadata addresses
   in the CSV policy too, closing its WireServer gap. Tests for each.
2. `feat(connector-http)`: the package: config and login schemas, request building (headers, query,
   JSON and form bodies, the refused headers, placeholders and secret references, encoding, the
   redactor), pagination, the records path, flattening into table rows through the CSV
   package's table reader, the guarded transport and the limits. Unit tests for each, and contract
   tests against recorded fixtures.
3. `feat(worker)`: the `http` warehouse mapping (`sheetsTableDaily` with `provider: "http"`),
   registration in the worker, and `http` in the app's custom data providers. Tests that a recorded
   sync lands in `wh.custom_daily` and is read back as `custom.` metrics, and a tenant isolation test
   for that path.
4. `feat(web)`: the login form, the wizard with the test request, the flag, the rate limit and the
   docs page (`apps/docs/content/docs/connectors/http.mdx`, with `BACKCAST_HTTP_ALLOW_PRIVATE` in
   the self-hosting settings). Role tests for every server action, phone and desktop screenshots,
   accessibility checks.
5. `feat(connector-http)`: OAuth2 client credentials.

Fixtures come from a **demo API**: a small JSON server in `packages/demo` that serves the demo data
generator's numbers with each pagination mode and auth type, so recordings are made against it,
never against a client's API. The same server stands in for the API in the end-to-end tests.

## Consequences

- A team can bring in daily numbers from most JSON APIs without code, and they behave like sheet
  numbers everywhere: `custom.` metrics in queries, the API, MCP and the assistant, with ADR 0015's
  rules (summed across connections with the same key, no currency, no targets yet).
- No migration and no change to the connector SDK, the warehouse schemas or the catalog. The
  shared code the connector leans on, the CSV package's table reader and egress guard, it uses
  through that package's public exports, as the Sheets connector and the AI package already do;
  the guard needs the wider exports of the first PR.
- An API that needs anything beyond v1 (authorization code, odd pagination, transforms) still needs
  a real connector or a sheet in between. Watching which ones people ask for says what to add next.
- A badly configured connection can cost a team its API quota; the page and request limits bound
  that, and the test request shows the shape before any sync runs.
- One more setting for self-hosters, `BACKCAST_HTTP_ALLOW_PRIVATE`, which the self-hosting docs and
  `docker/.env.example` must list.

## Settled at acceptance

A maintainer accepted this ADR as proposed on December 18, 2026: each open question takes its
recommended answer.

- **Per-connection restatement and backfill.** Fixed, as the ADR assumes: a 30-day restatement
  window and 365 days of backfill. A per-connection override would be an SDK change through its
  own ADR.
- **Finer failure codes.** No new codes. The connector reuses the existing
  `sync_state.last_error` codes and leaves detail to the test request.
- **OAuth2 client credentials in v1.** In, as the last PR of the stack, as the Decision has it.
- **Plain http on a private network.** No: https only in v1, even with
  `BACKCAST_HTTP_ALLOW_PRIVATE=on`, as the Decision has it.
- **Cloud cost.** The ADR gives no recommendation; it's a pricing call for the cloud repo, so it
  stays open there and doesn't block the build PRs here.

## Amended at build

Built as `@backcast/connector-http` (Beta), the `http` warehouse mapping (`sheetsTableDaily` with
`provider: "http"`), its registration in the worker and the web app, the login form and the
wizard with the test request. No migration and no change to the connector SDK, the warehouse
schemas or the catalog. The build departed from or settled the decision this way:

1. **No feature flag.** `BACKCAST_HTTP_CONNECTOR` isn't built: the maintainer doesn't want on/off
   switches for features, so HTTP request is in the new-connection list like every connector,
   marked Beta until a real API's numbers are checked.
2. **Egress, as ADR 0040 amends.** Every request goes through `ctx.http`, whose guard is the SDK's;
   `BACKCAST_HTTP_ALLOW_PRIVATE` isn't built, and `BACKCAST_EGRESS_ALLOW` opens addresses for this
   connector as for CSV. On top, the connector keeps its own rules: the URL check (`refuseUrl`,
   reused from the CSV package), its own redirect loop with `redirect: "manual"` (GET follows five
   on the same origin, other methods none) and a refused address turned into `PermanentError`.
3. **The demo API isn't built.** The connector's tests replay a made-up reporting API in
   `packages/connectors/http/test/fixtures/api.ts` (every pagination mode, bearer, Basic and client
   credentials), and the browser checks use a stand-in JSON API in `lib/e2e-google.ts`, beside the
   CSV file host. Both compute their numbers from the date; neither is a recording.
4. **Logins.** The credentials are `{ origin, auth, secrets, oauth? }`: `auth` records the preset
   the login was made with (never a secret), so the wizard starts with the preset's header for the
   person to see and edit. Presets are bearer (`token`), Basic (`username`, `password`), API key
   (`api_key`), OAuth2 client credentials (`client_id`, `client_secret`, a token URL, a scope and
   basic or body client auth) and any named secrets. `basic` and `access_token` are derived and
   can't be typed. Secrets hold visible ASCII only, since any may go in a header. A login with a
   secret reads only its own origin, whether or not a request uses one; a login with no secret
   (a public API) reads any origin. Logins are never edited, so a new origin is a new login, with
   its secrets typed again.
5. **The OAuth2 token** is fetched once per read (a sync window, or a test request) and only when
   the request refers to `{{secret.access_token}}`; a 400 or 401 from the token URL is
   `ReauthRequiredError`. The token URL may be on another origin than the login's.
6. **Placeholders.** A JSON string that is only `{{page}}` or `{{offset}}` becomes a number, as one
   that is only a Unix date does, so GraphQL variables and JSON paging work. The first page's
   `{{cursor}}` is empty, and a cursor or page parameter with no value is left off the query.
7. **Dates of records.** Digit strings of 9 to 11 digits are Unix seconds and 12 to 14 Unix
   milliseconds; a JSON number of other lengths reads as the table reader does (so `20261201` is a
   date). An ISO date and time with a zone is an instant, bucketed into the connection's zone; one
   without a zone keeps its date.
8. **Request dating.** A record takes its request's day with `dateFromRequest`, allowed only with
   one day per request; `dateColumn` is then left out of the config.
9. **Connection id.** Its external id is the URL's host and path and a hash of the method, URL,
   query and body, so two reports from one endpoint are two connections and the same request
   connected again changes its mapping. Headers aren't in it. The connection is named after the
   host and path unless the person names it.
10. **Logs.** A request is logged as its method, host and path (the contract harness treats the
    login's origin, as typed, as part of the credentials). The redactor skips values shorter than
    four characters, which would erase ordinary text.
11. **Limits added.** A JSON body nesting deeper than 256 levels is refused before parsing, so no
    walk can overflow; a metric or date value longer than 100 characters doesn't read. Every
    reader of configured or response text (placeholders, paths, the `Link` header, trimming
    zeros) uses loops and `indexOf`, never a regular expression that could backtrack.
12. **The test request** returns a status that isn't success, or a body that isn't records, as a
    result with the start of the body (500 characters, redacted), not an error, and never marks
    the login for a new secret. Its limit (20 a minute per workspace) uses the install's rate
    limiter, shared across web replicas when there's a database. "Show the rows this makes" sends
    the request again with the mapping, and counts against the same limit.
13. **Integrations** lists HTTP request as "Request per brand": its logins are made in a brand's
    Connections, as a CSV file's link is.
14. **Review fixes.** The test request redacts a body before cutting its excerpt, and shows a JSON
    body parsed and written again so a server's escapes (`\/`, `\u0026`) are undone first; the
    redactor also hunts PHP's and Go's JSON escapes and lowercase percent-encoding. A metric value
    holding a secret is dropped (no data, never 0) before it's read as a number, and counted. Each
    page is folded into its range's rows as it arrives, never held, and a window stops at 100,000
    rows with an error. Connecting counts against the test request's limit, since its check sends
    the request. A body cut off mid-read, or timing out mid-read, is a dropped connection, retried.
15. **Credentials a request mints** (a new key from a POST) aren't known secrets and show
    unredacted; accepted, since owners and admins are trusted with logins (Security).
