---
"@backcast/db": minor
"@backcast/web": minor
"@backcast/docs": patch
---

Add a client's Connections page, linked from its Overview: each connection's platform, account, time zone and currency, how each stream is syncing, and whether a login can reach it. Owners and admins can turn loading (`enabled`) and reporting (`in_reports`) on and off; members see the settings. `listClientConnections` and `setConnectionSwitches` in `@backcast/db` read and change them inside the workspace.
