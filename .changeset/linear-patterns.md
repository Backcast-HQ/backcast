---
"@backcast/auth": patch
"@backcast/connector-csv": patch
"@backcast/connector-ga4": patch
"@backcast/connector-gsc": patch
"@backcast/connector-klaviyo": patch
"@backcast/connector-merchant-center": patch
"@backcast/connector-shopify": patch
"@backcast/core": patch
"@backcast/semantic": patch
"@backcast/web": patch
---

A very long value can no longer slow down the patterns that clean up numbers, web addresses and order attribution. The one that mattered most checks an order's landing page for email addresses, since anyone who visits a store can choose that address.
