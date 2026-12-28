---
"@backcast/plugin-api": minor
"@backcast/web": minor
"@backcast/docs": patch
---

A host's plugin can require a workspace's members to sign in through its identity provider, with the
`requireSso` host service (CR-30, ADR 0064). It holds for people already signed in. Owners keep their
password, and API and MCP keys go on working.
