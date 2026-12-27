---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/web": patch
"@backcast/worker": patch
"@backcast/docs": patch
---

Plugins can list a workspace's published reports (`core.reports.published`) and make and revoke share links to them (`core.shareLinks`). A plugin's link shows on the report's page with the plugin's name, where owners and admins copy or revoke it like any other. Run `backcast migrate` (0120).
