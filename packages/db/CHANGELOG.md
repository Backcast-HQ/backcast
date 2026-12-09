# @backcast/db

## 0.3.0

### Minor Changes

- d44e9bd: Add query API keys (`api_keys`, ADR 0004). A key reads `bck_<key id>_<secret>`. Only a SHA-256 of the secret is stored, and the whole key is shown once when it's made. `createApiKey`, `listApiKeys` and `revokeApiKey` work inside a workspace. `systemDatabase.authenticateApiKey` turns a presented key into its workspace and client scope, comparing in constant time, and records when each key was last used.
- ec9611e: Record the newest reporting day each stream's syncs have made complete (`sync_state.complete_through`, migration 0013). A clean run sets it to the day before it started, less the source's reporting lag, once it has read up to that day. It never moves back.
- f87924a: Add the vault-backed credential store: `putCredentials` seals a connection's credentials, and `credentialStore` implements the SDK's `CredentialStore`, reading, refreshing and saving under one lock per connection.
- da28ae6: Daily FX reference rates: the worker fetches the ECB's euro rates after they're published (and at start if they're behind) and writes one row per currency per calendar day to `wh.fx_rates`, carrying the last rate over weekends and holidays for up to a week. The first run fills history from 2015. The request carries nothing about the deployment. Set `BACKCAST_FX=off` for a server without internet access or one that loads its own rates. Needs `DATABASE_SYSTEM_URL`, which compose and the quick start already pass.
- d1b1129: Declare every job with `defineJob`: payloads may hold only uuids, dates and fixed values, and the job queue refuses undeclared queues and any payload that doesn't match, whichever pg-boss method sends it. pg-boss is pinned to an exact version so schema upgrades are deliberate.
- 4876984: Add the `logins`, `login_credentials` and `connection_logins` tables (ADR 0010): a login is one authorization with a platform, owned by the workspace, and links to any number of connections of its provider, in priority order, with per-link failures and backoff. Nothing uses them yet; the credential store moves onto them next.
- e43460f: Dispatch connector syncs fairly: a scheduled `sync.dispatch` job finds due connections across workspaces as the system role, most overdue first and a few per workspace, and queues one `sync.connection` job each. A workspace runs at most two syncs at once across all workers. The worker now needs `DATABASE_SYSTEM_URL` once any connector is registered; compose and the quick start pass it.
- f6ce5f9: Syncs run through logins (ADR 0010). Credentials live on logins: `connection_credentials` is gone, the credential store reads `login_credentials` under one lock per login, and new helpers add a login (`saveLogin`), link it to a connection (`linkLogin`) and record how a login or link fared. A sync tries the connection's logins in priority order. A dead login is marked `reauth_required` for every connection it serves; a login that can't reach the account, or whose own quota is spent, backs off on that link; either way the next login reads the same stream. The dispatcher queues a connection only when one of its logins can serve it now.
- b971654: Add the workspace and client lists. Home lists the workspaces you belong to and opens the only one directly; a workspace page lists its clients with their reporting currency and time zone. A workspace you don't belong to is a 404. With `BACKCAST_DEMO=on`, someone with no workspaces can open the demo workspace. `@backcast/db` adds `workspacesForUser`, `withMember` (runs inside a workspace only after checking membership in the same transaction), `listClients`, `getClient`, `workspaceExists` and `addMember`. `@backcast/demo` exports `DEMO_WORKSPACE` alone from `@backcast/demo/workspace`.

### Patch Changes

- 61adaa6: The migrations folder's path no longer looks like an import, so bundlers (the web app's `next build`) don't try to resolve it.
- 37f18af: Connector SDK changes for logins (ADR 0010): the credential store and its refresh lock are keyed by login, and contexts carry `loginId`. A new `AccessDeniedError` says a login works but can't reach this account, and `ReauthRequiredError` now means only that the login itself is dead. `QuotaExhaustedError` says whether the login's or the account's quota ran out. An optional `identityKey` hook (checked by `loginIdentity`) names the person the credentials belong to. Until the logins table lands, the worker uses each connection as its own login.
- Updated dependencies [fa4a754]
- Updated dependencies [e50eb96]
- Updated dependencies [61adaa6]
- Updated dependencies [f24f2d8]
  - @backcast/core@0.3.0

## 0.2.0

### Minor Changes

- fb43ca4: Add `connections` (one platform account per client, with account zone and currency and separate `enabled` and `in_reports` flags), `connection_credentials` (sealed, read only by the worker) and `sync_state` (per connection and stream), all under row level security.
- 72b5934: Add the `raw` warehouse schema: `raw.records`, partitioned by month, holding each connector row as landed for rebuilding `wh`, plus `ensure_month_partitions` for creating partitions safely.
- 3d5b631: Add the `wh` warehouse schema with ad campaign facts (`wh.ad_campaign_daily`), the conversion action breakdown (`wh.ad_conversion_action_daily`), campaign and conversion action names (`wh.ad_campaigns`, `wh.ad_conversion_actions`) and shared daily exchange rates (`wh.fx_rates`).
- 17f2f1b: Add Shopify's sales model to the warehouse: `wh.shopify_sales` (one row per sale line, so returns land on the day they happen) and `wh.shopify_orders` (one row per order, with only a hashed customer key), both bucketed into the client's reporting zone and restated by order.
- 103cb2d: Add warehouse tables for GA4 sessions and key events, Search Console by device and by query, and Klaviyo campaign and flow sends by channel, with tenant isolation and checks on every count.
- b15c921: Install pg-boss's jobs schema in the migrate step and start the job runner in the worker (ADR 0008). The app roles get row rights only; the worker fails at boot if migrate hasn't run.

### Patch Changes

- 21b5eb9: Accept every tz database name in time zone columns (GMT, EST5EDT, Etc/GMT+5) while still rejecting UTC offsets, and check workspace and client zones too.
- 260fdc5: Add the warehouse's raw destination: connector syncs land in `raw.records` by delete-and-insert, by date window or by group, with partitions created first and rows the warehouse refuses reported as contract violations. `@backcast/db/testing` exposes the migrated test database helper to other packages.
- @backcast/core@0.2.0

## 0.1.0

### Minor Changes

- c400222: Sign-in with email and password through Better Auth. The first person on an install can sign up; later people join by invitation. Self-hosters must set BACKCAST_AUTH_SECRET (see docker/.env.example).
- 0cdb166: Encrypt saved credentials with a data key per workspace, wrapped by BACKCAST_MASTER_KEY, and scrub credentials from logs. Self-hosters must set BACKCAST_MASTER_KEY (see docker/.env.example).
- 8f31b71: Add `TenantDatabase` with `withWorkspace` and `withUser`, the RLS-scoped way to reach tenant data, and `postgresError` to unwrap Drizzle errors.
- 966e7f8: Ship one Docker image that runs as web, worker or migrate, and a Docker Compose stack for self-hosting with Caddy, Postgres 16 and nightly backups.
- 4535c7e: Add workspaces, users, memberships and clients with row level security, a SQL migrator with up and down migrations, and `ensureRoles` for the app and system database roles.

### Patch Changes

- Updated dependencies [0cdb166]
- Updated dependencies [95c8bdd]
- Updated dependencies [9dcf9b1]
  - @backcast/core@0.1.0
