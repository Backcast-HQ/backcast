# Merchant Center fixtures

These are not recordings. They are built by hand from Google's documented response shapes
(Merchant API `accounts.get`, `accounts.list`, `accounts.listSubaccounts` and `reports.search`
over `product_performance_view`, the OAuth token and OpenID userinfo endpoints), with made-up
account ids, made-up `Example` names, made-up products and made-up numbers. Nothing here comes
from a real Merchant Center account.

They follow what the documentation says the API sends: int64 metrics as strings, conversions as a
JSON number, conversion value as a Price in micros, and zero values left out (proto3 JSON).

Before release, re-record them from a Backcast dev Merchant Center account and strip tokens,
account ids and product data, so the contract tests run against what the Merchant API actually
sends.

`recordings.json` holds every exchange the contract test replays, matched on method, URL and the
request body fields each recording names. The last report recording names no query: it stands for
every other window (the connection check's day, and backfill's older months), which the API
answers with no `results`.
