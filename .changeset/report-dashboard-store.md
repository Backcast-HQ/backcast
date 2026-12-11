---
"@backcast/db": minor
"@backcast/reporting": minor
---

A brand can have one Dashboard report (migration 0056): `ensureDashboard` makes it from the core's new
`dashboard` starter and publishes it as version 1; it lists first, and `deleteReport` won't delete
it on its own.
