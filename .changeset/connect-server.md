---
"@backcast/db": minor
"@backcast/web": patch
---

The server side of connecting an account (ADR 0010). `lib/connect.ts` in the web app checks pasted credentials with the platform through the connector, saves them sealed as a login (reusing the login when the same one is added again), lists the accounts a login reaches, and connects the one picked after `describeAccount` and `check`. `@backcast/db` adds `Vault.fingerprint` (a keyed hash for logins that name no one), `saveConnection` and `getLogin`.
