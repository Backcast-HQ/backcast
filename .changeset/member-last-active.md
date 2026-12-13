---
"@backcast/db": minor
"@backcast/web": minor
"@backcast/docs": patch
---

Owners and admins see when each member was last active on the Members page, for example "Active 3 days ago", or "Not active yet". It's kept in `memberships.last_active_at` (migration 0060), written at most once an hour per person and workspace by their own signed-in page loads, actions and assistant questions, in the background so it never slows or fails a request. API keys, share-link views and anyone acting as the member don't count. `lastActive(tx, workspaceId)` in `@backcast/db` lists each member's time, as the app role or as `backcast_system`, and is a stable contract.
