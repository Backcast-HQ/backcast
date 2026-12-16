---
"@backcast/web": minor
"@backcast/semantic": minor
"@backcast/demo": minor
---

A source's picked fields in reports and targets (ADR 0044, Stack A step 7), behind `BACKCAST_SOURCE_FIELDS`. The report builder lists picked metrics under their source and picked dimensions among the breakdowns and filters, and reports name both by their platform's labels. A module whose values overlap by a picked dimension shows no total row, on the page or in its CSV file, and says why; one an account left out by not picking the dimension names that account. Targets can be set on picked metrics, paced when they add up over days. The demo picks an invented GA4 quote value.
