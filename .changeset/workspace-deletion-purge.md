---
"@backcast/db": minor
"@backcast/worker": minor
"@backcast/web": minor
---

A workspace can be scheduled for deletion (ADR 0039). While scheduled it's locked: its API keys, share links and invitations stop working and nothing syncs. When its time comes, the worker shreds its data keys and stored credentials, deletes its warehouse rows a connection, table and month at a time, then the workspace, its jobs and the accounts of people left in no workspace, keeping only a tombstone with no client data. Owners are emailed when deletion is scheduled and when it's done. Migration 0075 adds the schedule to workspaces and the `workspace_deletions` tombstone.
