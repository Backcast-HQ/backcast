# @backcast/worker

## 0.3.0

### Minor Changes

- ec9611e: Record the newest reporting day each stream's syncs have made complete (`sync_state.complete_through`, migration 0013). A clean run sets it to the day before it started, less the source's reporting lag, once it has read up to that day. It never moves back.
- da28ae6: Daily FX reference rates: the worker fetches the ECB's euro rates after they're published (and at start if they're behind) and writes one row per currency per calendar day to `wh.fx_rates`, carrying the last rate over weekends and holidays for up to a week. The first run fills history from 2015. The request carries nothing about the deployment. Set `BACKCAST_FX=off` for a server without internet access or one that loads its own rates. Needs `DATABASE_SYSTEM_URL`, which compose and the quick start already pass.
- 70b2a8f: Add `syncConnection`: one connection's streams through the SDK's `runSync` into raw and on into wh, with credentials refreshed under the connection's lock and each stream's outcome saved to `sync_state`.
- e43460f: Dispatch connector syncs fairly: a scheduled `sync.dispatch` job finds due connections across workspaces as the system role, most overdue first and a few per workspace, and queues one `sync.connection` job each. A workspace runs at most two syncs at once across all workers. The worker now needs `DATABASE_SYSTEM_URL` once any connector is registered; compose and the quick start pass it.
- f6ce5f9: Syncs run through logins (ADR 0010). Credentials live on logins: `connection_credentials` is gone, the credential store reads `login_credentials` under one lock per login, and new helpers add a login (`saveLogin`), link it to a connection (`linkLogin`) and record how a login or link fared. A sync tries the connection's logins in priority order. A dead login is marked `reauth_required` for every connection it serves; a login that can't reach the account, or whose own quota is spent, backs off on that link; either way the next login reads the same stream. The dispatcher queues a connection only when one of its logins can serve it now.

### Patch Changes

- d1b1129: Declare every job with `defineJob`: payloads may hold only uuids, dates and fixed values, and the job queue refuses undeclared queues and any payload that doesn't match, whichever pg-boss method sends it. pg-boss is pinned to an exact version so schema upgrades are deliberate.
- 37f18af: Connector SDK changes for logins (ADR 0010): the credential store and its refresh lock are keyed by login, and contexts carry `loginId`. A new `AccessDeniedError` says a login works but can't reach this account, and `ReauthRequiredError` now means only that the login itself is dead. `QuotaExhaustedError` says whether the login's or the account's quota ran out. An optional `identityKey` hook (checked by `loginIdentity`) names the person the credentials belong to. Until the logins table lands, the worker uses each connection as its own login.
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
  - @backcast/connectors-sdk@0.3.0
  - @backcast/demo@0.3.0

## 0.2.0

### Minor Changes

- 5d5fe95: Load the demo workspace on first boot when `BACKCAST_DEMO=on` (on by default in the quick start): the worker queues an exclusive `demo.load` job unless every demo stream is already recorded as synced over the whole year.
- b15c921: Install pg-boss's jobs schema in the migrate step and start the job runner in the worker (ADR 0008). The app roles get row rights only; the worker fails at boot if migrate hasn't run.

### Patch Changes

- Updated dependencies [471d7fa]
- Updated dependencies [fb43ca4]
- Updated dependencies [72b5934]
- Updated dependencies [21b5eb9]
- Updated dependencies [3d5b631]
- Updated dependencies [17f2f1b]
- Updated dependencies [103cb2d]
- Updated dependencies [e9cb914]
- Updated dependencies [5d5fe95]
- Updated dependencies [b15c921]
- Updated dependencies [e509e34]
- Updated dependencies [bcc67d0]
- Updated dependencies [260fdc5]
- Updated dependencies [479f9e4]
  - @backcast/demo@0.2.0
  - @backcast/db@0.2.0
  - @backcast/core@0.2.0

## 0.1.0

### Minor Changes

- 0cdb166: Encrypt saved credentials with a data key per workspace, wrapped by BACKCAST_MASTER_KEY, and scrub credentials from logs. Self-hosters must set BACKCAST_MASTER_KEY (see docker/.env.example).
- 966e7f8: Ship one Docker image that runs as web, worker or migrate, and a Docker Compose stack for self-hosting with Caddy, Postgres 16 and nightly backups.
- 95c8bdd: Optional server error reporting to your own Sentry or GlitchTip: set SENTRY_DSN. Events are scrubbed of credentials and personal data before they are sent. Off by default.

### Patch Changes

- Updated dependencies [c400222]
- Updated dependencies [0cdb166]
- Updated dependencies [8f31b71]
- Updated dependencies [966e7f8]
- Updated dependencies [95c8bdd]
- Updated dependencies [9dcf9b1]
- Updated dependencies [4535c7e]
  - @backcast/db@0.1.0
  - @backcast/core@0.1.0
