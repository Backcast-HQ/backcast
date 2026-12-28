---
"@backcast/db": minor
---

The database side of an email address's owner taking over an account made with it (ADR 0065): every
earlier way in and every sign-in ends, and the API keys, share links and invitations the account made
are revoked in every workspace. Nothing uses it yet. Migration 0129 lets the system role revoke share
links, and marks a Microsoft sign-in whose address Microsoft did not vouch for.
