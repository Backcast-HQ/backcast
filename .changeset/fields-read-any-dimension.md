---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

Fields read any dimension (ADR 0043, step 1), behind `BACKCAST_LOOKUP_TABLES`. A custom dimension's rules can read a source's own column dimension, such as `web.page` or `order.utm_source`, and a rule can answer a field's whole value as it is. Where a field applies is worked out from what it reads: a field over the page splits page views through GA4's page re-cut, and a metric without the page answers null with `not_by_dimension`, never an unsplit total. A field whose reads no source has together is refused on save. Fields over campaigns answer as before.
