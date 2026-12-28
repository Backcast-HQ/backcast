---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/web": patch
"@backcast/worker": patch
---

A host's plugin can register SAML identity providers for a workspace with `core.sso.register` and
`core.sso.remove`, in the web app and the worker (CR-30, ADR 0064). Nothing signs in through one yet.
Migration 0127 adds `sso_providers` and `sso_domains`.
