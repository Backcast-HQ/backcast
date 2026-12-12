# @backcast/connector-ga4

## 0.13.0

### Minor Changes

- 8e5fac0: Backcast now lands where sessions, orders and sales happened, at state or province level, never finer (ADR 0031). GA4 adds a `geo_daily` stream (sessions by country, region and channel group) into the new `wh.web_geo_daily` re-cut, and Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on its order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place. The demo brand's sessions and orders are spread across every US state and a few places abroad.

### Patch Changes

- Updated dependencies [3b9cc7c]
- Updated dependencies [74b724a]
  - @backcast/connectors-sdk@0.13.0

## 0.12.0

### Patch Changes

- @backcast/connectors-sdk@0.12.0

## 0.11.0

### Patch Changes

- @backcast/connectors-sdk@0.11.0

## 0.10.0

### Patch Changes

- @backcast/connectors-sdk@0.10.0

## 0.9.0

### Patch Changes

- @backcast/connectors-sdk@0.9.0

## 0.8.0

### Patch Changes

- @backcast/connectors-sdk@0.8.0

## 0.7.0

### Patch Changes

- @backcast/connectors-sdk@0.7.0

## 0.6.0

### Patch Changes

- @backcast/connectors-sdk@0.6.0

## 0.5.0

### Patch Changes

- @backcast/connectors-sdk@0.5.0

## 0.4.0

### Patch Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- Updated dependencies [31fe64a]
  - @backcast/connectors-sdk@0.4.0

## 0.3.0

### Minor Changes

- 3ebcb32: Add the GA4 connector: sessions by channel, source and medium, and key events by event name, per property day, with Google token refresh, the login's Google identity, property discovery and the property's time zone and currency. Reports over ten metrics are split and joined, every page is read, exhausted property tokens wait for their reset, and sampled reports are read again a day at a time.

### Patch Changes

- Updated dependencies [37f18af]
  - @backcast/connectors-sdk@0.3.0

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
