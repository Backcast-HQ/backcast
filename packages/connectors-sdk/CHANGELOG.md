# @backcast/connectors-sdk

## 0.24.0

No changes in this release.

## 0.23.0

### Patch Changes

- 25c5278: Requests to platforms and AI providers go through undici 8, keeping to HTTP/1.1 as before. Running Backcast from source needs Node 22.19 or later; the Docker image already has it.

## 0.22.0

### Minor Changes

- cd005b4: AI base URLs reach public addresses only, unless the operator lists addresses on the server's own
  network in `BACKCAST_AI_EGRESS_ALLOW`: comma-separated `host:port` entries, and IP addresses or CIDR
  ranges with an optional port, such as `host.docker.internal:11434`. `BACKCAST_AI_PRIVATE_URLS` is
  removed. A base URL the server may not reach gets one message on the settings form, saying the
  operator must add it there. The quick start image allows Ollama's and LM Studio's default local
  ports; Compose allows nothing by default. The connector SDK exports `parseAddressRange`, the parser
  `BACKCAST_EGRESS_ALLOW` uses.

  Upgrade: if a workspace uses a model on your own network (Ollama, LM Studio, a server on your LAN),
  set `BACKCAST_AI_EGRESS_ALLOW` on the web app to its host and port, such as
  `host.docker.internal:11434` or `ollama:11434`, before you start the new version, or its assistant
  stops answering. Remove `BACKCAST_AI_PRIVATE_URLS` from your `.env`; it's ignored.

  Security: AI base URLs no longer reach private and loopback addresses by default.

### Patch Changes

- 3987cfc: Security: `ctx.http` follows redirects itself and drops every credential header, not just `Authorization`, on a redirect to another origin.

## 0.21.0

No changes in this release.

## 0.20.0

### Minor Changes

- c2efebf: Okendo and Judge.me reviews now restate their whole history every day, 20 years back, as ADR 0047
  decided. A review of any age that's unpublished, deleted or re-rated leaves its day by the next
  daily pass, and a new connection loads 20 years of reviews instead of ten. The connector SDK allows
  a restatement window and backfill of up to 7,305 days (`MAX_WINDOW_DAYS`), up from 366 and 3,660,
  and its contract tests check that a stream reading its whole history every pass has nothing older
  to backfill.

## 0.19.0

No changes in this release.

## 0.18.0

### Minor Changes

- d09f22e: The second step of restating a record stream against its live ids (ADR 0041): the SDK's `Destination` gains `beginLiveIds`, `stageLiveIds`, `reconcileLiveIds` and `abandonLiveIds`. The warehouse stages a listing in `raw.live_ids` a batch at a time, then compares it with the groups raw and the stream's wh table hold, deleting the missing ones from both in one transaction or holding the pass. A group landed after the listing started is never deleted. The worker's destination and the SDK's `MemoryDestination` implement them too. Nothing lists yet.

  Upgrade: none.

- 245dba7: HubSpot deals deleted permanently, or while syncing was off, now leave Backcast (ADR 0041). Once a week, after a clean sync, the worker lists every deal HubSpot still has and removes the ones it no longer has from raw and wh. A pass that would remove more than a tenth of the deals (and more than 10) removes none. It's logged, and the reason is kept on the stream's sync state. The SDK adds `runLiveIds`, which stages the listing in batches of 5,000 and removes nothing when the listing fails or stops.

  Upgrade: none.

- 751282a: The first step of restating a record stream against its live ids (ADR 0041): a stream with `restateBy` may declare `liveIds` (how often, and an async listing of every group id the platform still has). The SDK adds `liveIdsDue` and `checkLiveIds` (the hold on a pass that would delete too much), and `StreamState` keeps when the last listing finished and started. Migration 0102 adds the staging tables `raw.live_id_listings` and `raw.live_ids` behind RLS, and three columns on `sync_state`. Nothing lists yet.

  Upgrade: none. The migration runs on start.

### Patch Changes

- f324170: A held weekly check of a stream's records (ADR 0041) now shows on the Health page, in its connection's row, and an owner or admin can accept its deletions there within a week. Accepting records who and when and queues the connection's sync, which runs the check once at its start on the ids it listed, sparing any record changed since. The daily sweep deletes listings a stopped worker left behind and the listed ids of held checks over a week old.

  The check's reason is now plain words: "The weekly check of deals found 24 of 120 deals no longer on HubSpot (20%), over the 10% limit, so nothing was removed." The Health page names a HubSpot connection's platform HubSpot, not hubspot.

  Upgrade: none.

## 0.17.0

No changes in this release.

## 0.16.0

### Minor Changes

- a09cf1f: A field family's standard metrics name the catalog key they land as (ADR 0044, Stack A step 5): `FamilyMetric.key`, such as `event_count` for GA4's `eventCount` or `spend` for Google Ads' `metrics.cost_micros`, filled in for GA4 and Google Ads, with `familyMetricKeys` to map a family's. Migration 0090 stores that map on each dimension pick (`connection_field_picks.family_metrics`), written by `saveFieldPick`, so a query can group a standard metric by a picked dimension. Nothing reads it yet.
- 41d7329: The connector SDK gains the `fields` capability (ADR 0044, Stack A step 1): a connector can declare its platform's field families, list the account's catalog, check a pick before it's saved and read picked fields as long rows. The SDK plans each read, lands the rows (zeros dropped, long values cut, email-shaped values redacted, 2,000 values a pick a day with the tail folded into `(other)`, a `sum` added and any other metric never added) and keeps each pick's own backfill, so a new pick loads its year without re-reading the others. A stream can list the config keys it reads (`readsConfig`), and a config change resets only the streams reading a changed key; changing the picks resets none. Connecting an account again keeps its picks. Nothing reads picks yet: GA4 and Google Ads implement the capability in later steps, behind `source_fields`.

## 0.15.0

### Minor Changes

- 572b319: A connector's `ctx.http` reaches public addresses only (ADR 0040). The connector SDK's new
  `@backcast/connectors-sdk/egress` export, `guardedHttp`, sends with undici's own fetch through a
  pool that checks the address each connection actually goes to, on every redirect and for an address
  written in the URL, and refuses private, loopback, link-local and cloud metadata addresses. The
  worker and the web app's connect flow hand it to every connector, and the CSV connector now sends
  through `ctx.http` instead of a guard of its own. `BACKCAST_EGRESS_ALLOW` lists addresses and CIDR
  ranges on a self-hoster's own network that connectors may reach as well.

  Upgrade: if you set `BACKCAST_CSV_ALLOW_PRIVATE=on` to read CSV files from your own network, list
  those servers' addresses in `BACKCAST_EGRESS_ALLOW` instead, on the web app and the worker, such as
  `BACKCAST_EGRESS_ALLOW=192.168.1.20`. `BACKCAST_CSV_ALLOW_PRIVATE=on` still works in this release,
  with a warning at startup, and goes in the next minor release. A `BACKCAST_EGRESS_ALLOW` entry that
  isn't an address or range stops the web app and the worker at startup, as does
  `BACKCAST_E2E_FAKE_GOOGLE=on` with `NODE_ENV=production`: that flag is for browser checks only.

  Security: CSV links can no longer reach a cloud metadata address that sits in public address space.

## 0.14.0

No changes in this release.

## 0.13.0

### Minor Changes

- 3b9cc7c: Connectors can pseudonymize a person's platform ID with `ctx.pseudonymize(id)` (ADR 0034). It returns the lowercase hex HMAC-SHA256 of the ID under a key for the workspace, which the runner derives from the workspace's earliest data key; the connector never sees the key. The same ID gives the same pseudonym in every connection of a workspace, one that can't be linked to another workspace's, and it survives data key and master key rotation.

  The SDK's `testContext` pseudonymizes under a fixed `TEST_PSEUDONYM_KEY`, or under `pseudonymKey` to stand in for another workspace. The change is additive: no existing connector changes.

- 74b724a: A stream can set `everyHours` to run incrementally at most that often instead of on every sync, for detail that needn't refresh hourly (ADR 0035). Backfill chunks still run when due.

## 0.12.0

No changes in this release.

## 0.11.0

No changes in this release.

## 0.10.0

No changes in this release.

## 0.9.0

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

### Patch Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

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
