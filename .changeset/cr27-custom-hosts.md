---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/web": minor
"@backcast/worker": patch
"@backcast/docs": patch
---

A host's plugin can serve a workspace on a domain of its own (CR-27, ADR 0063). `customHost` says
whose domain a host is: it then opens that workspace's share links and no other's, and its pages.
`customOrigin` puts the workspace's share links, invitations, connection alerts and the links in a
plugin's email on the domain, and an unsubscribe link in it opens there. With no plugin, or for a host
no plugin knows, nothing changes.
