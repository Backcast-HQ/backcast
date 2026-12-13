---
"@backcast/web": patch
---

Redirects to sign-in and back from connecting an account go to the install's public address (`BACKCAST_BASE_URL`), not the address the server binds, so the quick start no longer sends you to `http://0.0.0.0:3000` after connecting a Google account.
