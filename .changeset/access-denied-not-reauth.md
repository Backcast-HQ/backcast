---
"@backcast/worker": patch
"@backcast/db": patch
---

A connection whose account the platform refuses to every login now says "The login no longer has access to this account." instead of "No login could reach the account. Sign in to the platform again." Signing in again never fixed it: the account's access does. When any of the logins needs signing in again, it still says so. The logins themselves stay working for their other accounts, as before.
