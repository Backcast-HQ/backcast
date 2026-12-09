---
"@backcast/plugin-api": minor
"@backcast/core": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/docs": minor
---

With workspace subdomains on, invitation and connection-alert emails link to the workspace's own host, and a workspace can't take the shared host's label as its address. A new optional `slugPolicy` host service lets a host add its own rules for workspace addresses. Without the setting or a plugin nothing changes.
