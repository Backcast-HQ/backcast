---
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/db": minor
"@backcast/core": minor
"@backcast/ui": minor
"@backcast/docs": minor
---

Backcast now tells you when a connection goes down. When a login needs someone to sign in again, or a stream fails two syncs in a row, the brand's Overview and Connections pages show a banner naming it, and the workspace's owners and admins get one email; they get one more when it's syncing again. Each owner and admin can turn the emails off for themselves under **Notifications**. Without email set up, the worker logs each alert instead.
