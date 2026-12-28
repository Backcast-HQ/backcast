---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/auth": patch
"@backcast/web": minor
"@backcast/docs": patch
---

People can sign in through a workspace's SAML identity provider, where a host's plugin offers it with
the `sso` host service (CR-30, ADR 0064). Sign-in then asks for an email address first. A provider
only ever opens its own workspace. With no plugin, signing in looks and works as before. Migration
0128 adds `sso_requests`, `membership_departures` and `users.made_by_provider`, and lets a sign-in held
to one workspace come from a provider.

Someone who leaves a workspace, or is removed, can only come back by invitation, and someone invited
gets their latest invitation's role and brands, or none if it ran out or was withdrawn. An account with
a way in of its own is signed in to once before a provider's sign-in joins it, and a browser signed in as someone else is
asked before it switches accounts.
