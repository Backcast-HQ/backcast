# @backcast/connectors-sdk

## 0.3.0

### Minor Changes

- 37f18af: Connector SDK changes for logins (ADR 0010): the credential store and its refresh lock are keyed by login, and contexts carry `loginId`. A new `AccessDeniedError` says a login works but can't reach this account, and `ReauthRequiredError` now means only that the login itself is dead. `QuotaExhaustedError` says whether the login's or the account's quota ran out. An optional `identityKey` hook (checked by `loginIdentity`) names the person the credentials belong to. Until the logins table lands, the worker uses each connection as its own login.

## 0.2.0

No changes in this release.

## 0.1.0

### Minor Changes

- 5ccaae3: Add `listAccounts` and `describeAccount` for account discovery, time zone and currency, and let a connection choose among the API versions a connector supports (`api.alsoSupported`, `apiVersionOf`), with per-connection sunset warnings.
- 9bbce9c: Add the connector contract: connector and stream declarations, window planning for incremental and backfill reads, the restatement safety check, retry rules and API sunset warnings.
- f53aac4: Add a `refresh` hook for expiring tokens and `freshCredentials`, which refreshes under a per-connection lock and saves rotated tokens before they're used.
- 7de7816: Add the reference sync runner, the contract test harness (`@backcast/connectors-sdk/testing`) with recorded HTTP and an in-memory destination, a fake connector that passes it, and a CI warning 90 days before a pinned API version is retired.
- 6b87c83: Add `QuotaExhaustedError` for quotas that won't refill within a run, `rateLimit.sharedBy` for budgets shared across an account or the whole app, and `ctx.reportUsage` so connectors can pass platform usage to the dispatcher.
- c95160b: Add `timestampColumn` and `restateBy` for record streams whose records change after the fact (Shopify orders and returns), and `quickWindowDays` for a short re-read between full passes (Meta).
- b03aa83: Add week, month and snapshot grains with period-aligned windows, fixed time zones, re-cut and capped stream declarations, `decimalString` and `microsToDecimal`, and reject fractional JS numbers in rows.
