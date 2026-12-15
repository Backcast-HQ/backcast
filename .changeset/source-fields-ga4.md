---
"@backcast/connector-ga4": minor
"@backcast/docs": patch
---

GA4 implements the connector SDK's `fields` capability (ADR 0044, Stack A step 3), behind `BACKCAST_SOURCE_FIELDS`. Its catalog is the property's own, from the Data API's `getMetadata`, standard and custom fields alike, with rates GA4 gives without their parts, custom fields named for a person's details and revenue or cost metrics the login can't read marked as not offered. Picks are checked with `checkCompatibility`. Picked reads land each dimension with its scope's metrics and each metric by its scope's base dimensions, people counts per day, ISO week and month, fields GA4 renamed under their old ids, and fields it no longer has skipped. Picked reads report the property's hourly tokens and stop for the hour at half of what the standard reports left.
