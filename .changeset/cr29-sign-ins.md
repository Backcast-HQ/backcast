---
"@backcast/db": minor
"@backcast/auth": minor
"@backcast/web": patch
"@backcast/worker": patch
"@backcast/docs": patch
---

Where a host turns the audit log on (CR-29, ADR 0061), it also records sign-ins, sign-outs and failed
sign-ins in every workspace the account is a member of, with the IP address (behind a trusted proxy)
and browser, and the start, opening and end of sessions as a member. `createAuth` takes `onSession`,
told when someone signs in or out.
