---
"@backcast/web": minor
"@backcast/db": patch
---

**Forgot your password?** on the sign-in page mails a link that sets a new one (ADR 0065). It gives one
answer for every address, whether or not it has an account. An account whose address was never
confirmed becomes its address's owner's: its API keys and share links are listed, to keep the ones
they know. Someone is told by email when how they sign in changes. Without email, `backcast
reset-password <email>` on the server prints a link.
