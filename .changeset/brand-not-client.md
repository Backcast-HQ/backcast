---
"@backcast/web": minor
"@backcast/docs": minor
"@backcast/core": minor
"@backcast/db": minor
"@backcast/goals": minor
"@backcast/semantic": minor
"@backcast/warehouse": minor
"@backcast/worker": minor
"@backcast/demo": minor
"@backcast/ui": patch
"@backcast/connectors-sdk": patch
"@backcast/connector-csv": patch
"@backcast/connector-ga4": patch
"@backcast/connector-gsc": patch
"@backcast/connector-sheets": patch
---

A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.
