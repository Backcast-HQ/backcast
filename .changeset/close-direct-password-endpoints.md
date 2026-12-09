---
"@backcast/auth": minor
"@backcast/web": patch
---

Close Better Auth's HTTP routes that check a password: `POST /api/auth/sign-in/email`, `/sign-up/email`, `/verify-password` and `/change-password` now answer 404. With IP tracking off, its rate limiter couldn't tell callers apart, so they took unlimited guesses. The app's sign-in and sign-up forms, which have their own throttle, are now the only way in. `DISABLED_PATHS` lists the closed routes.
