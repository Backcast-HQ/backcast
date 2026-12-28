---
"@backcast/plugin-api": minor
"@backcast/db": patch
"@backcast/web": minor
"@backcast/docs": patch
---

A host's plugin can put its own name, logo and footer around share links and the app as a client
sees it, and take "Powered by Backcast" off, with the `frame` host service (CR-27, ADR 0063). The
logo is fetched, checked and served by Backcast. With no plugin, both look as before.
