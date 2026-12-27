---
"@backcast/web": patch
---

The assistant works with workspace subdomains (`BACKCAST_WORKSPACE_DOMAIN`). Its calls were sent on to the shared host, which refused them as coming from another site.
