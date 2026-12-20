---
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

Connect Okendo and Judge.me, both in beta (ADR 0047): Okendo with the store's Okendo User ID and Merchant API key, Judge.me with the shop's domain and private API token, each pasted once and sealed like every credential. Each connection takes the brand's reporting time zone, so reviews count on the brand's days. The worker syncs both; Integrations gains an Okendo and a Judge.me row for their saved logins, and the docs' connector table lists them.

Upgrade: none.
