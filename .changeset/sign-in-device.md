---
"@backcast/web": patch
---

Someone guessing passwords can no longer lock an account's owner out when the app can't see client addresses (`BACKCAST_TRUSTED_PROXY_HOPS` unset or `0`, as in the quick start or the image run without Compose). There, failed sign-ins counted against the email alone, so ten wrong passwords locked everyone out of that account for 15 minutes. Now a browser where the account has signed in before gets a device cookie (an HMAC with `BACKCAST_AUTH_SECRET`, bound to that email), and its failed sign-ins count on their own. Browsers that never signed in as the account still share its count. Next gives server actions no socket address, and X-Forwarded-For is still ignored without a trusted proxy.
