---
"@backcast/auth": patch
"@backcast/web": patch
---

The sign-up form no longer tells anyone which email addresses have accounts. Signing up without an invitation's link used to answer "There's already an account with that email" for an address with one and "Sign-up is by invitation only" for any other (or, with `BACKCAST_EMAIL_VERIFICATION` on, "check your email" against the refusal). Now the sign-up rule is asked before the address is looked up, and everyone it refuses sees "Sign-up needs an invitation link. If you already have an account, sign in instead." `@backcast/auth`'s `createAuth` adds `signUpWithPassword`, which the web app's form uses.
