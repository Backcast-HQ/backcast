# Google Ads fixtures

These responses are **built by hand from the Google Ads API reference** (REST, v26), not recorded
from a live account: no development account was available when the connector was written. Every
id, name and number is made up (`Demo Campaign 1`, customer `1234567890`, manager `9876543210`).

They follow the documented shapes: `googleAds:searchStream` returns an array of batches with
`results`, `fieldMask` and `requestId`; int64 fields (ids, impressions, clicks, micros) are JSON
strings, doubles (conversions, values) are JSON numbers, and fields at their default value are left
out. Errors use the `GoogleAdsFailure` detail with an `errorCode` per error.

**Before release, re-record every file here from a real development or test account**, strip
tokens, account ids and names, and check the connector still passes. Each recording lists the
request it answers (`method`, `url`, and strings the request body must contain).

`fields.json` holds the exchanges the fields capability makes (ADR 0044): `googleAdsFields:search`
for the resources, segments, metrics and attributes, with each field's `selectableWith`, and the
picked `searchStream` queries, every field and value invented.
