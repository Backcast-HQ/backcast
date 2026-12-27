---
"@backcast/db": patch
"@backcast/web": patch
"@backcast/plugin-api": patch
"@backcast/semantic": patch
---

A `client` role for people a team reports to (migration 0123): read-only, always held to some brands, and refused by every page and action that doesn't let clients in. A client sees their brands' Overview, published reports and social posts, with shared targets and notes only. A plugin's email to `members` goes to the team and never to clients, its `replyTo` can't be a client's address, and `core.query` and `core.goals` give a client their own brands with shared targets, whatever is asked for. Nothing in the app gives the role yet.
