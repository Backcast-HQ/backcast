---
"@backcast/reporting": minor
"@backcast/db": minor
"@backcast/core": patch
---

Add saved reports' storage and definition format (ADR 0019): the `reports` table (migration 0035)
with RLS and its `system_all` policy, helpers that check a definition before saving it and refuse
a save that lost a race, and in `@backcast/reporting` the versioned definition schema, report date
ranges, and the compiler that turns each module into query API requests. `@backcast/core` exports
`MetricKey` and a browser-safe `@backcast/core/query` entry. Nothing in the app uses it yet.
