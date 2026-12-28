---
"@backcast/db": minor
"@backcast/web": minor
"@backcast/docs": patch
---

People can sign in on a workspace's custom domain (CR-27, ADR 0063): they sign in on the shared host
and come back with a one-use token that works for two minutes, in that browser, on that domain. The
sign-in opens that workspace alone, and signing out on either host ends both. Migration 0126 adds
`session_handoffs`.
