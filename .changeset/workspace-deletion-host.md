---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/web": patch
---

A host plugin can delete a workspace for its own processes, with no signed-in session, through `core.workspaces.deleteWorkspace` and cancel one with `core.workspaces.cancelWorkspaceDeletion` (ADR 0039). Both are offered in the web app and the worker.
