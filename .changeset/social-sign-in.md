---
"@backcast/web": minor
"@backcast/auth": minor
"@backcast/docs": minor
---

Your team can sign in with Google or Microsoft. Set `BACKCAST_GOOGLE_SIGN_IN=on` with `BACKCAST_GOOGLE_CLIENT_ID` and `_SECRET` (the same Google client that connects accounts) or `BACKCAST_MICROSOFT_CLIENT_ID` and `_SECRET` (an Entra app registration; `BACKCAST_MICROSOFT_TENANT_ID` limits it to one tenant, default `common`), and register `<base URL>/api/auth/callback/<google|microsoft>`. The sign-in page, and an invitation opened signed out, then offer **Continue with Google** and **Continue with Microsoft**. Who gets in doesn't change: the first account is made with a password, and after it people join by invitation. A provider can make a new account only for an invited address it vouches for, and sign in to an existing account, a password one included, only for an address it vouches for. Sign-in asks only for name and email, and the tokens are stored encrypted. Google always vouches; Microsoft does for personal accounts, and for work or school accounts when the app sends the `verified_primary_email` claim. `@backcast/auth` adds `socialProviders` to `createAuth`, and `microsoftEmailVerified` and `socialSignUpAllowed`.
