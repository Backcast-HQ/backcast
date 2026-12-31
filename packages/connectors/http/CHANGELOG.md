# @backcast/connector-http

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0
  - @backcast/connector-csv@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [eeb4712]
- Updated dependencies [6b575a9]
- Updated dependencies [25c5278]
  - @backcast/connector-csv@0.23.0
  - @backcast/connectors-sdk@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0
  - @backcast/connector-csv@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [a06c053]
  - @backcast/connector-csv@0.21.0
  - @backcast/connectors-sdk@0.21.0

## 0.20.0

### Minor Changes

- 9b183a0: New HTTP request connector, in beta (ADR 0027): daily numbers from a JSON API a team configures itself, without code. A login holds named secrets and the one origin they may go to; the connection's request (method, URL, headers, query, a JSON or form body, the date range in the API's format, days per request, pagination by page, offset, cursor or next URL, and where the records are) refers to them as `{{secret.<name>}}`, so members who see the connection never see a secret. Bearer, Basic, API key and OAuth2 client credentials logins are offered as presets. Every request goes through the egress guard, follows same-origin redirects on GET only, and is bounded in size, pages, requests and time; secrets are redacted from logs, errors, test results and the rows a sync lands.

  An HTTP request connection's metric fields land in `wh.custom_daily` as `custom.` metrics named after their labels, as a sheet's or CSV file's columns do.

  In the app, **Add a connection** offers **HTTP request**: a login form for the API's origin and secrets, then a wizard to build the request, test it (one request, first page, 20 tests a minute per workspace), map its fields with optional labels, see the rows and `custom.` keys they make, and connect. `BACKCAST_EGRESS_ALLOW` opens addresses on your own network to it as to CSV links.

  Upgrade: none.

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0
  - @backcast/connector-csv@0.20.0
