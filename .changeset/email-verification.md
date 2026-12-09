---
"@backcast/auth": minor
"@backcast/web": minor
"@backcast/docs": minor
---

Optional email verification for password sign-up. Set `BACKCAST_EMAIL_VERIFICATION=on`, with email set up, and a password sign-up gets a confirmation link by email and can't sign in until it follows it; signing in before then sends a new link. Google and Microsoft sign-in never join an account whose address isn't confirmed. Off by default: without the setting, sign-up works as before. `createAuth` in `@backcast/auth` takes an `emailVerification` option with the sender.
