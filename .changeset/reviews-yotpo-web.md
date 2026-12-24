---
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

Connect Yotpo, in beta (ADR 0047, #344): with the store's ID (app key) and API secret, pasted once and sealed like every credential. The connection takes the brand's reporting time zone, so reviews count on the brand's days. The worker syncs it; Integrations gains a Yotpo row for its saved logins, and the docs' connector table lists it.

Upgrade: none.
