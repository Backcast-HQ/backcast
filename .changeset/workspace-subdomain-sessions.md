---
"@backcast/web": minor
"@backcast/auth": minor
"@backcast/docs": minor
---

With workspace subdomains on, one sign-in on the shared host covers every workspace's host: the session cookie is shared across the domain, signing in from a workspace's page returns there, and signing out anywhere signs out everywhere. Membership is still checked on every request. Without the setting nothing changes.
