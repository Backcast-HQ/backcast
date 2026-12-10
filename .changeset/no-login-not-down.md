---
"@backcast/web": patch
---

A connection with no login at all, like the demo workspace's, no longer says "Needs a login" on the Connections and Health pages or shows under Health's "Needs a login" filter. It says "Loaded", with a note that it doesn't sync and its data stays in reports. It was already never counted as down for the banner and alert emails; now every screen agrees. A connection whose logins need signing in again still says "Needs a login".
