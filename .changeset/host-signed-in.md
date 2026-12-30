---
"@backcast/web": minor
"@backcast/plugin-api": minor
---

A host's own pages on the shared host can ask `GET /api/signed-in` who is signed in. Unlike Better
Auth's `get-session`, it knows someone their organization's identity provider signed in, and says which
workspace that sign-in opens. A provider's sign-in also comes back to such a page when it began there.
