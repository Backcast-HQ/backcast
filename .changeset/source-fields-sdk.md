---
"@backcast/connectors-sdk": minor
"@backcast/db": minor
"@backcast/worker": patch
"@backcast/web": patch
"@backcast/docs": patch
---

The connector SDK gains the `fields` capability (ADR 0044, Stack A step 1): a connector can declare its platform's field families, list the account's catalog, check a pick before it's saved and read picked fields as long rows. The SDK plans each read, lands the rows (zeros dropped, long values cut, email-shaped values redacted, 2,000 values a pick a day with the tail folded into `(other)`, a `sum` added and any other metric never added) and keeps each pick's own backfill, so a new pick loads its year without re-reading the others. A stream can list the config keys it reads (`readsConfig`), and a config change resets only the streams reading a changed key; changing the picks resets none. Connecting an account again keeps its picks. Nothing reads picks yet: GA4 and Google Ads implement the capability in later steps, behind `source_fields`.
