---
"@backcast/db": minor
"@backcast/core": minor
"@backcast/auth": minor
"@backcast/web": minor
---

Each new account remembers where its sign-up came from: the first-touch `utm_source`, `utm_medium` and `utm_campaign` on the sign-up page's URL, kept in `users.signup_source` (migration 0073), or null when it had none. Sign-ups through Google and Microsoft keep them too, carried across the provider's round trip in a short-lived cookie. The app shows it nowhere; a host plugin reads it with `signupSource(tx, userId)` from `@backcast/db`, as `backcast_system`, a stable contract like `lastActive`.
