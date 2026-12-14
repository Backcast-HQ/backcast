---
"@backcast/web": minor
"@backcast/db": minor
---

Owners can delete a workspace from Settings > Workspace (ADR 0039). They must have signed in within the last 15 minutes and type the workspace's address to confirm. The workspace is locked at once and deleted after 7 days. Until then every page shows when it goes, owners can cancel, and other members can leave. While it's locked, changes, the assistant, report exports, connecting accounts and sessions as a member are refused.
