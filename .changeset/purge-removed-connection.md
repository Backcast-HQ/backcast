---
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/db": minor
"@backcast/docs": minor
---

Removing a connection is now quick, however much data it synced. The connection leaves the page, every report and every sync at once, with its efforts settled and its logins deleted as before; the worker deletes its data in the background, a month at a time, and retries until it's done. Connecting the same account again waits until that has finished.
