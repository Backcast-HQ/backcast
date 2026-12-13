---
"@backcast/db": minor
"@backcast/web": minor
"@backcast/docs": patch
---

Owners and admins see when each member was last active on the Members page, such as "Active 3 days ago" or "Not active yet" (migration 0060). A member's own signed-in page loads, actions and assistant questions count, recorded at most once an hour per person and workspace, in the background so it never slows or fails a request. API keys, share link views and anyone operating as the member don't count.

A host plugin can read the same times for daily and monthly active users with `lastActive(tx, workspaceId)` from `@backcast/db`, as `backcast_system`. Its signature is kept stable, like the migration exports.
