---
"@backcast/db": minor
"@backcast/web": minor
"@backcast/worker": patch
"@backcast/docs": patch
---

Add **Sync now** to each connection on a client's Connections page, for owners and admins. It queues the same job the dispatcher does, through the new `queueSync` in `@backcast/db` (which the dispatcher now uses too), so a connection is never queued twice or synced twice at once. `createSyncQueue` holds the sync queue's options in one place for the worker and the web app, and `listClientConnections` now counts `logins.ready`: working logins not backing off.
