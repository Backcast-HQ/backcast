---
"@backcast/web": minor
"@backcast/docs": patch
---

Add an API keys page to workspace settings, at `/w/<slug>/settings/api-keys` and in the workspace's menu. Owners and admins make keys for every brand or one brand, choose whether a workspace-wide key also sees internal targets (with a warning that such a key must never feed anything people outside the team see), copy the new key from the one place it's ever shown, and revoke keys after confirming. Members see the list read-only. The menu now lights only its most specific item for the current page. The "Query the API" guide says where to make a key.
