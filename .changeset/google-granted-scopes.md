---
"@backcast/web": minor
"@backcast/db": minor
---

Google sign-in asks with incremental authorization (`include_granted_scopes`), so a Google product added later extends the same grant, and reads back the scopes Google granted. They're recorded on the login (`logins.granted_scopes`, migration 0080), and a sign-in whose product box was unticked on Google's screen adds nothing and says so plainly.
