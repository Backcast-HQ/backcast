---
"@backcast/connectors-sdk": minor
"@backcast/connector-ga4": patch
"@backcast/connector-google-ads": patch
"@backcast/core": minor
"@backcast/db": minor
"@backcast/docs": patch
---

A field family's standard metrics name the catalog key they land as (ADR 0044, Stack A step 5): `FamilyMetric.key`, such as `event_count` for GA4's `eventCount` or `spend` for Google Ads' `metrics.cost_micros`, filled in for GA4 and Google Ads, with `familyMetricKeys` to map a family's. Migration 0090 stores that map on each dimension pick (`connection_field_picks.family_metrics`), written by `saveFieldPick`, so a query can group a standard metric by a picked dimension. Nothing reads it yet.
