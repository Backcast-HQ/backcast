---
"@backcast/core": minor
"@backcast/semantic": minor
---

The query API groups and filters by two built-in breakdowns every brand has, `platform` and
`campaign_name`, beside custom dimensions, and `filter` also takes a list of up to five filters on
different dimensions, all of which must match (ADR 0019). Both are additive: a request that worked
before means the same.
