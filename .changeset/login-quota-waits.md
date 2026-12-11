---
"@backcast/worker": patch
---

A connection whose every login has spent its own call limit, such as a Meta user's (Meta's error 17), now shows **Waiting for quota** until the first limit resets, instead of **Failing** with "No login could reach the account. Sign in to the platform again." It waits for Meta's reset time, or an hour when Meta doesn't give one. If another of its logins needs signing in again, it still says so.
