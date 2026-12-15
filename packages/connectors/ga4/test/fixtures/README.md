# GA4 fixtures

These are not recordings. They are built by hand from Google's documented response shapes
(Data API `runReport`, Admin API `properties.get` and `accountSummaries.list`, the OAuth token
and OpenID userinfo endpoints, and the standard Google API error body), with made-up ids, names
and numbers. Nothing here comes from a real property.

Before release, re-record them from a Backcast dev property and strip tokens and ids, so the
contract tests run against what GA4 actually sends.

- `recordings.json`: every exchange the contract test replays, matched on method, URL and the
  request body fields each recording names.
- `fields.json`: the exchanges the fields capability makes (ADR 0044): the Data API's
  `getMetadata`, `checkCompatibility` and picked `runReport`s, with invented custom fields and
  values.
- `errors.json`: Google error bodies for the error classification tests.
