---
"@backcast/web": minor
"@backcast/auth": minor
"@backcast/docs": minor
---

Your team can sign in with Google or Microsoft. Set `BACKCAST_GOOGLE_SIGN_IN=on` with `BACKCAST_GOOGLE_CLIENT_ID` and `_SECRET` (the same Google client that connects accounts) or `BACKCAST_MICROSOFT_CLIENT_ID` and `_SECRET` (an Entra app registration; `BACKCAST_MICROSOFT_TENANT_ID` limits it to one tenant, default `common`), and register `<base URL>/api/auth/callback/<google|microsoft>`. The sign-in page, and an invitation opened signed out, then offer **Continue with Google** and **Continue with Microsoft**. Who gets in doesn't change: the first account is made with a password, and after it people join by invitation. A provider can make a new account only for an invited address it vouches for; an account made with a password keeps signing in with its password. Google always vouches for the address; Microsoft does when its `xms_edov` claim says the address's domain is verified (add the `email` and `xms_edov` optional claims). Sign-in asks only for name and email, the access token is stored encrypted and the ID token not at all. `@backcast/auth` adds `socialProviders` and `allowSocialSignUp` to `createAuth`, and exports `microsoftEmailVerified` and `socialSignUpAllowed`.
