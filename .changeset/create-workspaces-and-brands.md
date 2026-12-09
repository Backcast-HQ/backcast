---
"@backcast/db": minor
"@backcast/web": minor
---

Create workspaces and add brands from the app. "Create a workspace" (name and address) makes the creator its owner; "Add a brand" (name, reporting time zone from the IANA list, reporting currency as ISO 4217) is for owners and admins. `@backcast/db` adds `createWorkspace`, which inserts the workspace and its owner's membership in one transaction and throws `SlugTakenError` for an address in use, and `createBrand`, which runs inside the workspace's transaction under RLS.
