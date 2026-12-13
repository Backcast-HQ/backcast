---
"@backcast/db": minor
---

Adds the record of operate-as sessions (migration 0059, ADR 0030): a time-limited session as a workspace member, started by a plugin for its staff. The table stores only hashes of the link's and the cookie's tokens, caps a session at 30 minutes and never renews one. A link opens once, even under races. Nothing starts a session yet; the service, its enforcement and the banner follow.
