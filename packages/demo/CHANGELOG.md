# @backcast/demo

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
