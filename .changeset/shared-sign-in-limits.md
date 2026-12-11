---
"@backcast/db": minor
"@backcast/plugin-api": minor
"@backcast/web": minor
---

Sign-in limits now hold across several web replicas. Sign-in and sign-up attempts per address, failed sign-ins per account and confirmation emails count in a new `rate_limits` table, so two replicas behind a load balancer no longer give each visitor twice the allowance. The limits themselves are unchanged. Keys are stored as an HMAC made with `BACKCAST_AUTH_SECRET`, never as an address or email, and ended windows are deleted as new attempts arrive. Without a database the counts stay in memory, as before. A host plugin can count somewhere else with the new `rateLimiter` host service. Share link pages are still limited per process.

Upgrade: a new migration, 0048, which the `migrate` step applies. Nothing else to do.
