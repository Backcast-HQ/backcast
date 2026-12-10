---
"@backcast/web": patch
"@backcast/core": patch
---

A connection with no login at all, like the demo workspace's, no longer says "Needs a login" on the Connections and Health pages, or shows under Health's "Needs a login" filter. Once it has data it says "Loaded", with a note that it doesn't sync, and MCP's `sync_status` reports its state as `loaded`. The banner and alert emails already never counted it as down, so now every screen agrees. A connection whose logins need signing in again still says "Needs a login".
