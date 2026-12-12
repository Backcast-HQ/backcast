# @backcast/demo

## 0.13.0

### Minor Changes

- 8e5fac0: Backcast now lands where sessions, orders and sales happened, at state or province level, never finer (ADR 0031). GA4 adds a `geo_daily` stream (sessions by country, region and channel group) into the new `wh.web_geo_daily` re-cut, and Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on its order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place. The demo brand's sessions and orders are spread across every US state and a few places abroad.

### Patch Changes

- Updated dependencies [20f7b3a]
- Updated dependencies [92cc6e7]
- Updated dependencies [3b9cc7c]
- Updated dependencies [08229ec]
- Updated dependencies [a5d3994]
- Updated dependencies [796d129]
- Updated dependencies [5e0337c]
- Updated dependencies [3b04155]
- Updated dependencies [d57c9a2]
- Updated dependencies [8e5fac0]
- Updated dependencies [3c65b75]
- Updated dependencies [74b724a]
- Updated dependencies [3b44f04]
- Updated dependencies [65aaf1a]
  - @backcast/db@0.13.0
  - @backcast/connectors-sdk@0.13.0
  - @backcast/warehouse@0.13.0
  - @backcast/goals@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [b325694]
- Updated dependencies [98bb177]
- Updated dependencies [7c4c407]
- Updated dependencies [282735f]
  - @backcast/db@0.12.0
  - @backcast/warehouse@0.12.0
  - @backcast/goals@0.12.0
  - @backcast/connectors-sdk@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [854c3b5]
- Updated dependencies [aedee74]
- Updated dependencies [aa44345]
- Updated dependencies [0e198e6]
- Updated dependencies [2211eb7]
- Updated dependencies [f8d9417]
- Updated dependencies [6e6ed69]
- Updated dependencies [418395b]
- Updated dependencies [6dbf5c3]
- Updated dependencies [03a030b]
- Updated dependencies [b861f6e]
- Updated dependencies [2cf30b2]
- Updated dependencies [67a5f7f]
- Updated dependencies [254e896]
- Updated dependencies [d646386]
- Updated dependencies [bbdd92e]
- Updated dependencies [4317a6d]
- Updated dependencies [1f3b1e1]
- Updated dependencies [3109495]
- Updated dependencies [349b9f0]
  - @backcast/db@0.11.0
  - @backcast/warehouse@0.11.0
  - @backcast/goals@0.11.0
  - @backcast/connectors-sdk@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [fd0182b]
- Updated dependencies [95b4a4f]
- Updated dependencies [2991a2e]
- Updated dependencies [5d6f9b8]
- Updated dependencies [6cc9317]
- Updated dependencies [a5deccd]
- Updated dependencies [c15f87f]
  - @backcast/goals@0.10.0
  - @backcast/db@0.10.0
  - @backcast/warehouse@0.10.0
  - @backcast/connectors-sdk@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/db@0.9.0
  - @backcast/goals@0.9.0
  - @backcast/warehouse@0.9.0
  - @backcast/connectors-sdk@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [85964db]
  - @backcast/warehouse@0.8.0
  - @backcast/db@0.8.0
  - @backcast/goals@0.8.0
  - @backcast/connectors-sdk@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0
  - @backcast/warehouse@0.7.0
  - @backcast/goals@0.7.0
  - @backcast/connectors-sdk@0.7.0

## 0.6.0

### Minor Changes

- 17da177: Each brand has a **Conversions** tab: for a month, every Google Ads and Meta conversion action with its category, count, share and value, a check that Google's actions add up to its own conversions total, and Meta's overlapping types listed apart so nothing is counted twice.

### Patch Changes

- Updated dependencies [3ef0344]
- Updated dependencies [7db4851]
- Updated dependencies [ab222c2]
- Updated dependencies [409ee1d]
- Updated dependencies [4927ea3]
- Updated dependencies [7e6e3e7]
- Updated dependencies [6a350a1]
- Updated dependencies [0688124]
- Updated dependencies [1cc8b53]
  - @backcast/db@0.6.0
  - @backcast/goals@0.6.0
  - @backcast/warehouse@0.6.0
  - @backcast/connectors-sdk@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [25934c4]
- Updated dependencies [217cfd1]
- Updated dependencies [e37e448]
- Updated dependencies [e4d8bac]
- Updated dependencies [aa1bdc0]
  - @backcast/db@0.5.0
  - @backcast/goals@0.5.0
  - @backcast/warehouse@0.5.0
  - @backcast/connectors-sdk@0.5.0

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- bd9baba: Loading the demo now turns its campaigns and flows into efforts, as the worker does after each sync (ADR 0011), so the goals screens have something to show. A reload makes none twice and keeps any engagements set on them. `demoLoaded` also needs those efforts, so a demo loaded before this change loads once more on the next boot.
- bd9baba: Run the browser checks in CI. `pnpm --filter @backcast/demo load` loads the demo workspace into a migrated database in the foreground, for CI and local e2e databases. The Playwright config keeps a trace and a screenshot of each failed test, and never reuses a stray server in CI.

### Patch Changes

- Updated dependencies [31fe64a]
- Updated dependencies [cca33f5]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [25a3e0f]
- Updated dependencies [31fe64a]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [16394ba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [0fdee50]
- Updated dependencies [fdf23e6]
  - @backcast/db@0.4.0
  - @backcast/goals@0.4.0
  - @backcast/warehouse@0.4.0
  - @backcast/connectors-sdk@0.4.0

## 0.3.0

### Patch Changes

- b971654: Add the workspace and client lists. Home lists the workspaces you belong to and opens the only one directly; a workspace page lists its clients with their reporting currency and time zone. A workspace you don't belong to is a 404. With `BACKCAST_DEMO=on`, someone with no workspaces can open the demo workspace. `@backcast/db` adds `workspacesForUser`, `withMember` (runs inside a workspace only after checking membership in the same transaction), `listClients`, `getClient`, `workspaceExists` and `addMember`. `@backcast/demo` exports `DEMO_WORKSPACE` alone from `@backcast/demo/workspace`.
- Updated dependencies [d44e9bd]
- Updated dependencies [ec9611e]
- Updated dependencies [f87924a]
- Updated dependencies [61adaa6]
- Updated dependencies [da28ae6]
- Updated dependencies [d1b1129]
- Updated dependencies [4876984]
- Updated dependencies [37f18af]
- Updated dependencies [e43460f]
- Updated dependencies [f6ce5f9]
- Updated dependencies [b971654]
  - @backcast/db@0.3.0
  - @backcast/warehouse@0.3.0
  - @backcast/connectors-sdk@0.3.0

## 0.2.0

### Minor Changes

- 471d7fa: Add the Google Ads and Meta mappings into `wh` (campaign facts, conversion actions and their names), let a window mapping upsert names into a dimension table, and reshape the demo's ad streams to the streams those mappings read.
- e9cb914: Add `loadDemo`, which creates the demo workspace and loads the demo year through `raw` and `wh` with the real mappings, idempotently.
- 5d5fe95: Load the demo workspace on first boot when `BACKCAST_DEMO=on` (on by default in the quick start): the worker queues an exclusive `demo.load` job unless every demo stream is already recorded as synced over the whole year.
- e509e34: Add the Klaviyo mappings into `wh` (campaign and flow sends by channel, with their names), and reshape the demo's email streams to the streams those mappings read.
- bcc67d0: Add the Shopify mappings into `wh` (sale lines and orders, restated by order and dated in the client's reporting zone) with a registry of group loaders, and reshape the demo's Shopify data into orders and sale lines, returns included.
- 479f9e4: Add the GA4 and Search Console mappings into `wh` (sessions by channel, key events by name, search by device and by capped query) and an exact `multiplyDecimal`, and reshape the demo's web and search streams to the streams those mappings read.

### Patch Changes

- Updated dependencies [471d7fa]
- Updated dependencies [fb43ca4]
- Updated dependencies [72b5934]
- Updated dependencies [21b5eb9]
- Updated dependencies [3d5b631]
- Updated dependencies [17f2f1b]
- Updated dependencies [103cb2d]
- Updated dependencies [b15c921]
- Updated dependencies [e509e34]
- Updated dependencies [bcc67d0]
- Updated dependencies [9b30b08]
- Updated dependencies [260fdc5]
- Updated dependencies [67de72a]
- Updated dependencies [479f9e4]
  - @backcast/warehouse@0.2.0
  - @backcast/db@0.2.0
  - @backcast/connectors-sdk@0.2.0

## 0.1.0

### Minor Changes

- efd0be5: Add a seeded generator for a year of demo data across Shopify, Google Ads, Meta, GA4, Search Console and Klaviyo.
