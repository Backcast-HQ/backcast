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

The `change_event` exchanges (ADR 0053, `change_events`) are made up from the `ChangeEvent`
reference: a budget raised, a campaign paused and renamed in one edit, an ad group's CPC bid, a new
ad and a new keyword in the recent window, and a bidding strategy switched in the older one. A real
recording must confirm:

- `changeDateTime` comes as `yyyy-MM-dd HH:mm:ss.ffffff` in the account's time zone, with no offset.
- `changedFields` comes as one comma-separated string of field paths in lowerCamelCase, relative
  to the changed resource (`status,name`), and not as `{ paths: [...] }`.
- `oldResource` and `newResource` hold only the changed resource's own object (`campaign`,
  `adGroup`, `campaignBudget`, `adGroupAd`), with its changed fields filled in.
- `campaign` and `adGroup` are filled for budget, criterion and ad changes, and `campaign` may be
  empty for a shared budget's.
- A `LIMIT` of 10,000 is accepted, and a `change_date_time` range starting 29 days back in the
  account's zone isn't refused as too old.

The two settings queries (ADR 0053's `settings_snapshot`, `FROM campaign` and `FROM ad_group` with
no `WHERE`) are made up from the `Campaign`, `CampaignBudget` and `AdGroup` references. A real
recording must confirm that `campaignBudget.period` comes as `DAILY` for a daily budget (and
`CUSTOM_PERIOD` for a total one, without `amountMicros`), `amountMicros` is an int64 string, and
`status` is filled for every campaign and ad group, removed ones included.
