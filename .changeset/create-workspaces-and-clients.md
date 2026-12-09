---
"@backcast/db": minor
"@backcast/web": minor
---

Create workspaces and add clients from the app. "Create a workspace" (name and address) makes the creator its owner; "Add a client" (name, reporting time zone from the IANA list, reporting currency as ISO 4217) is for owners and admins. `@backcast/db` adds `createWorkspace`, which inserts the workspace and its owner's membership in one transaction and throws `SlugTakenError` for an address in use, and `createClient`, which runs inside the workspace's transaction under RLS.
