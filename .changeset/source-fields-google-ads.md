---
"@backcast/connector-google-ads": minor
"@backcast/docs": patch
---

Google Ads implements the connector SDK's `fields` capability (ADR 0044, Stack A step 4), behind `BACKCAST_SOURCE_FIELDS`. Its catalog is Google's own, from the Google Ads API's field service: every segment and metric of the campaign resource and the campaign and ad group attributes, with rates not offered. Picks are checked against each field's `selectable_with`. A picked segment or attribute lands with the core measures Google reports by it (only the conversion columns by conversion action), a picked metric lands by campaign or ad group, and unique users land per week and month. Fields Google no longer lists are skipped.
