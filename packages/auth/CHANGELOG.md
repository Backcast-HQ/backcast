# @backcast/auth

## 0.24.0

### Minor Changes

- b1ab2a7: The link that confirms a new account's address can open a page that asks for the account's password
  (ADR 0065), so a click alone no longer makes a password work on an account the address's owner didn't
  make. They can set a password of their own instead.
- 96feb00: A signed-in person can set or change their password, and add or remove Google and Microsoft
  (ADR 0065): only with a sign-in from the last fifteen minutes, never the last way that works, and
  ending their other sign-ins when one is changed or removed.

### Patch Changes

- 779be2e: Continue with Google or Microsoft recognizes someone who already has an account (ADR 0065). Where the
  account's address was never confirmed, a page asks for its password once, and both ways work from then
  on. Someone who doesn't remember it goes on without: the account becomes theirs, and the old password
  stops working. Where Microsoft hasn't checked whose the address is, the page asks for the password or
  mails a link, and says the same whether or not there's an account.
- Updated dependencies [2402471]
- Updated dependencies [9834cbf]
  - @backcast/db@0.24.0
  - @backcast/core@0.24.0

## 0.23.0

### Minor Changes

- 57cb494: Where a host turns the audit log on (CR-29, ADR 0061), it also records sign-ins, sign-outs and failed
  sign-ins in every workspace the account is a member of, with the IP address (behind a trusted proxy)
  and browser, and the start, opening and end of sessions as a member. `createAuth` takes `onSession`,
  told when someone signs in or out.
- 7cc0e80: Asks a SAML identity provider to sign someone in, and checks what it answers (CR-30, ADR 0064), with
  `@node-saml/node-saml` 5.2.0. Nothing uses it yet.
- cd3c8cb: A Google or Microsoft sign-in for an address that already has an account can be held, for fifteen
  minutes and in the one browser, until the person enters the account's password or shows the address is
  theirs (ADR 0065). Off until the page for it is there. Better Auth's own routes for linking and
  unlinking a provider, changing an address and resetting a password answer 404, and a sign-in that was
  under way when the way in it used was taken away gets no session.

  A Microsoft account whose address Microsoft doesn't vouch for no longer makes an account by itself,
  whatever a plugin's `auth.allowSocialSignUp` says: the rule is asked only once the address is proven,
  so its `emailVerified` is always true. An address from a provider that lowercasing would turn into
  another one is refused.

- 42d014f: Links that set a new password (ADR 0065): good once, for half an hour. The new password ends every
  sign-in, on workspaces' own domains and through an identity provider too. Nothing makes one until the
  page it opens is there. Migration 0131 adds `password_resets`.

### Patch Changes

- 796f1cf: People can sign in through a workspace's SAML identity provider, where a host's plugin offers it with
  the `sso` host service (CR-30, ADR 0064). Sign-in then asks for an email address first. A provider
  only ever opens its own workspace. With no plugin, signing in looks and works as before. Migration
  0128 adds `sso_requests`, `membership_departures` and `users.made_by_provider`, and lets a sign-in held
  to one workspace come from a provider.

  Someone who leaves a workspace, or is removed, can only come back by invitation, and someone invited
  gets their latest invitation's role and brands, or none if it ran out or was withdrawn. An account with
  a way in of its own is signed in to once before a provider's sign-in joins it, and a browser signed in as someone else is
  asked before it switches accounts.

- eeb4712: A very long value can no longer slow down the patterns that clean up numbers, web addresses and order attribution. The one that mattered most checks an order's landing page for email addresses, since anyone who visits a store can choose that address.
- Updated dependencies [ee707be]
- Updated dependencies [4a5b411]
- Updated dependencies [0c65fc2]
- Updated dependencies [ae6da7b]
- Updated dependencies [1e9b91a]
- Updated dependencies [b3e8880]
- Updated dependencies [5b3e8b9]
- Updated dependencies [d12d462]
- Updated dependencies [57cb494]
- Updated dependencies [5e1ab64]
- Updated dependencies [796f1cf]
- Updated dependencies [0dcaaf1]
- Updated dependencies [eeb4712]
- Updated dependencies [bee1252]
- Updated dependencies [e2dad9c]
- Updated dependencies [98c3da3]
- Updated dependencies [e375ad7]
- Updated dependencies [085fdbf]
- Updated dependencies [8bb504e]
- Updated dependencies [0105835]
- Updated dependencies [af6e5b1]
- Updated dependencies [42d014f]
- Updated dependencies [f9ccffb]
- Updated dependencies [26ae5ec]
- Updated dependencies [cad34a6]
  - @backcast/db@0.23.0
  - @backcast/core@0.23.0

## 0.22.0

### Minor Changes

- 8e8d5b8: A new install's first account now needs a one-time setup code. Until now whoever reached the sign-up page first became the owner, and a public domain shows up in certificate logs minutes after it gets a certificate, so a scanner could claim an install before its operator. While there are no accounts, the web app prints a fresh code to its log each time it starts (`docker compose logs web`, or the quick start's own output), keeps only a hash of it, and the sign-up page asks for it. It works once, and stops working when the first account exists; restart the web app to print a new one. Invitations work as before, and a plugin's own sign-up rule replaces the code along with the rest of the core's rule.

### Patch Changes

- 2a4fbf3: The sign-up form no longer tells anyone which email addresses have accounts. Signing up without an invitation's link used to answer "There's already an account with that email" for an address with one and "Sign-up is by invitation only" for any other (or, with `BACKCAST_EMAIL_VERIFICATION` on, "check your email" against the refusal). Now the sign-up rule is asked before the address is looked up, and everyone it refuses sees "Sign-up needs an invitation link. If you already have an account, sign in instead." `@backcast/auth`'s `createAuth` adds `signUpWithPassword`, which the web app's form uses.
- Updated dependencies [032f73d]
- Updated dependencies [b6deed7]
- Updated dependencies [1233dfb]
- Updated dependencies [bae0c6b]
- Updated dependencies [c02e2d0]
- Updated dependencies [8e8d5b8]
  - @backcast/db@0.22.0
  - @backcast/core@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [e4dd7c0]
- Updated dependencies [3edd1c7]
- Updated dependencies [6266fb6]
- Updated dependencies [30b88a9]
  - @backcast/core@0.21.0
  - @backcast/db@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [00f5887]
- Updated dependencies [bf17c0d]
- Updated dependencies [5f697dc]
- Updated dependencies [de98539]
- Updated dependencies [9c0909d]
- Updated dependencies [b1e32bd]
- Updated dependencies [01965bf]
- Updated dependencies [5afe453]
- Updated dependencies [bcb7bac]
- Updated dependencies [168a968]
- Updated dependencies [1537002]
- Updated dependencies [0e8b646]
- Updated dependencies [2134693]
- Updated dependencies [ce96a1d]
  - @backcast/core@0.20.0
  - @backcast/db@0.20.0

## 0.19.0

### Patch Changes

- Updated dependencies [67fd1f8]
- Updated dependencies [071f0ff]
- Updated dependencies [85a4e65]
- Updated dependencies [1b85b5b]
- Updated dependencies [44c3fd2]
- Updated dependencies [c5d13dc]
- Updated dependencies [dd29922]
- Updated dependencies [144cb22]
  - @backcast/db@0.19.0
  - @backcast/core@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [60c7108]
- Updated dependencies [3e0ffbc]
- Updated dependencies [4879815]
- Updated dependencies [bef4869]
- Updated dependencies [0bf0c5e]
- Updated dependencies [38abddd]
- Updated dependencies [770780e]
- Updated dependencies [f324170]
- Updated dependencies [751282a]
- Updated dependencies [62347bf]
- Updated dependencies [78d80a9]
- Updated dependencies [aec9c9b]
- Updated dependencies [d5410a8]
- Updated dependencies [86636bc]
- Updated dependencies [a81f95d]
- Updated dependencies [036e1da]
- Updated dependencies [76e92f4]
- Updated dependencies [afe3d8d]
  - @backcast/db@0.18.0
  - @backcast/core@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [a498410]
- Updated dependencies [b2947a5]
- Updated dependencies [575739c]
- Updated dependencies [484b533]
- Updated dependencies [71dba73]
- Updated dependencies [4bb9b53]
- Updated dependencies [0bae06c]
- Updated dependencies [31cad81]
- Updated dependencies [f5aee50]
- Updated dependencies [bcae581]
- Updated dependencies [a4eaa1d]
- Updated dependencies [6955e12]
  - @backcast/core@0.17.0
  - @backcast/db@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [5982125]
- Updated dependencies [9101414]
- Updated dependencies [0418167]
- Updated dependencies [317831c]
- Updated dependencies [bf21b27]
- Updated dependencies [aea2c21]
- Updated dependencies [419f12b]
- Updated dependencies [db9771f]
- Updated dependencies [fcb2fa8]
- Updated dependencies [f8b577a]
- Updated dependencies [ef41507]
- Updated dependencies [11a12c6]
- Updated dependencies [b2e0378]
- Updated dependencies [674251d]
- Updated dependencies [a09cf1f]
- Updated dependencies [311269b]
- Updated dependencies [e913b61]
- Updated dependencies [9a924d1]
- Updated dependencies [2b68136]
- Updated dependencies [d5feecf]
- Updated dependencies [41d7329]
- Updated dependencies [1d2db8d]
- Updated dependencies [0c8c3e0]
- Updated dependencies [e8a5fae]
  - @backcast/core@0.16.0
  - @backcast/db@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [c6b3a10]
- Updated dependencies [eb20048]
- Updated dependencies [430dba1]
- Updated dependencies [138c7df]
- Updated dependencies [536893e]
- Updated dependencies [3467998]
- Updated dependencies [f08cc25]
- Updated dependencies [d3c94f6]
- Updated dependencies [4b7d7ba]
- Updated dependencies [1b9ca86]
- Updated dependencies [41ecdb0]
- Updated dependencies [7e4f378]
- Updated dependencies [b07f5cb]
- Updated dependencies [2a2f340]
  - @backcast/db@0.15.0
  - @backcast/core@0.15.0

## 0.14.0

### Minor Changes

- 7c30bcb: Each new account remembers where its sign-up came from: the first-touch `utm_source`, `utm_medium` and `utm_campaign` on the sign-up page's URL, kept in `users.signup_source` (migration 0073), or null when it had none. Sign-ups through Google and Microsoft keep them too, carried across the provider's round trip in a short-lived cookie. The app shows it nowhere; a host plugin reads it with `signupSource(tx, userId)` from `@backcast/db`, as `backcast_system`, a stable contract like `lastActive`.

### Patch Changes

- ffb330a: A plugin can resend a verification email or an invitation for a host's support staff, through `core.support` in its `start`: `resendVerification(userId)` and `resendInvitation(workspaceId, invitationId)`. Each sends the same email the app sends, within the same hourly limits, and nothing a customer sends can reach them. An invitation sent again is replaced by a new one, whose link works for seven days; its id comes back as `invitationId`.
- Updated dependencies [406d3f1]
- Updated dependencies [7c30bcb]
- Updated dependencies [ffb330a]
- Updated dependencies [409e25e]
- Updated dependencies [b62c06b]
- Updated dependencies [7b87162]
- Updated dependencies [290c3f5]
  - @backcast/core@0.14.0
  - @backcast/db@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [1993eb6]
- Updated dependencies [1993eb6]
- Updated dependencies [1993eb6]
- Updated dependencies [92cc6e7]
- Updated dependencies [1993eb6]
- Updated dependencies [3b9cc7c]
- Updated dependencies [97d4e6b]
- Updated dependencies [aaff27e]
- Updated dependencies [f27bdb0]
- Updated dependencies [c272583]
- Updated dependencies [08229ec]
- Updated dependencies [a5d3994]
- Updated dependencies [796d129]
- Updated dependencies [5e0337c]
- Updated dependencies [d57c9a2]
- Updated dependencies [8e5fac0]
- Updated dependencies [3b44f04]
- Updated dependencies [ddad6d3]
- Updated dependencies [a57657c]
- Updated dependencies [c277224]
- Updated dependencies [65aaf1a]
- Updated dependencies [1993eb6]
  - @backcast/db@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [b325694]
- Updated dependencies [98bb177]
- Updated dependencies [7c4c407]
- Updated dependencies [282735f]
  - @backcast/db@0.12.0

## 0.11.0

### Patch Changes

- f8d9417: An idle database connection that Postgres ends, when it restarts or fails over or a proxy closes a quiet connection, no longer crashes web or the worker. It's logged as a warning, with its error code and never the connection string, and the next query opens a new connection.
- Updated dependencies [854c3b5]
- Updated dependencies [aedee74]
- Updated dependencies [aa44345]
- Updated dependencies [0e198e6]
- Updated dependencies [2211eb7]
- Updated dependencies [f8d9417]
- Updated dependencies [6e6ed69]
- Updated dependencies [418395b]
- Updated dependencies [6dbf5c3]
- Updated dependencies [03a030b]
- Updated dependencies [b861f6e]
- Updated dependencies [2cf30b2]
- Updated dependencies [67a5f7f]
- Updated dependencies [254e896]
- Updated dependencies [d646386]
- Updated dependencies [bbdd92e]
- Updated dependencies [4317a6d]
- Updated dependencies [1f3b1e1]
- Updated dependencies [3109495]
- Updated dependencies [349b9f0]
  - @backcast/db@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [95b4a4f]
- Updated dependencies [2991a2e]
- Updated dependencies [5d6f9b8]
- Updated dependencies [6cc9317]
- Updated dependencies [a5deccd]
- Updated dependencies [c15f87f]
  - @backcast/db@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/db@0.9.0

## 0.8.0

### Minor Changes

- 23d77e4: Optional email verification for password sign-up. Set `BACKCAST_EMAIL_VERIFICATION=on`, with email set up, and a password sign-up gets a confirmation link by email and can't sign in until it follows it; signing in before then sends a new link. Google and Microsoft sign-in never join an account whose address isn't confirmed. Off by default: without the setting, sign-up works as before. `createAuth` in `@backcast/auth` takes an `emailVerification` option with the sender.
- 3203efd: With workspace subdomains on, one sign-in on the shared host covers every workspace's host: the session cookie is shared across the domain, signing in from a workspace's page returns there, and signing out anywhere signs out everywhere. Membership is still checked on every request. Without the setting nothing changes.

### Patch Changes

- @backcast/db@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [3ef0344]
- Updated dependencies [7db4851]
- Updated dependencies [ab222c2]
- Updated dependencies [409ee1d]
- Updated dependencies [4927ea3]
- Updated dependencies [7e6e3e7]
- Updated dependencies [6a350a1]
- Updated dependencies [0688124]
- Updated dependencies [1cc8b53]
  - @backcast/db@0.6.0

## 0.5.0

### Minor Changes

- e37e448: Invite your team. Each workspace has a Members page. Owners and admins invite someone by email as a member or admin and get a link to send them, shown once, working for 7 days, once, and only for that address. The invitation page lets them create an account, or sign in, and join. Owners change roles; owners remove anyone, admins remove members, and anyone can leave, but a workspace always keeps an owner. Sign-up is open to the first account and to addresses with an open invitation. Migration 0020 adds `invitations` (only a hash of each token is stored) and lets members of a workspace see each other's name and email there. `@backcast/db` adds `listMembers`, `setMemberRole`, `removeMember`, `createInvitation`, `listInvitations` and `revokeInvitation`, and the system database's `invitationByToken` and `acceptInvitation`. The UI kit gains a `members` icon.
- 3d8ca5c: Your team can sign in with Google or Microsoft. Set `BACKCAST_GOOGLE_SIGN_IN=on` with `BACKCAST_GOOGLE_CLIENT_ID` and `_SECRET` (the same Google client that connects accounts) or `BACKCAST_MICROSOFT_CLIENT_ID` and `_SECRET` (an Entra app registration; `BACKCAST_MICROSOFT_TENANT_ID` limits it to one tenant, default `common`), and register `<base URL>/api/auth/callback/<google|microsoft>`. The sign-in page, and an invitation opened signed out, then offer **Continue with Google** and **Continue with Microsoft**. Who gets in doesn't change: the first account is made with a password, and after it people join by invitation. A provider can make a new account only for an invited address it vouches for; an account made with a password keeps signing in with its password. Google always vouches for the address; Microsoft does when its `xms_edov` claim says the address's domain is verified (add the `email` and `xms_edov` optional claims). Sign-in asks only for name and email, the access token is stored encrypted and the ID token not at all. `@backcast/auth` adds `socialProviders` and `allowSocialSignUp` to `createAuth`, and exports `microsoftEmailVerified` and `socialSignUpAllowed`.

### Patch Changes

- Updated dependencies [25934c4]
- Updated dependencies [217cfd1]
- Updated dependencies [e37e448]
- Updated dependencies [e4d8bac]
- Updated dependencies [aa1bdc0]
  - @backcast/db@0.5.0

## 0.4.0

### Minor Changes

- bd9baba: Close Better Auth's HTTP routes that check a password: `POST /api/auth/sign-in/email`, `/sign-up/email`, `/verify-password` and `/change-password` now answer 404. With IP tracking off, its rate limiter couldn't tell callers apart, so they took unlimited guesses. The app's sign-in and sign-up forms, which have their own throttle, are now the only way in. `DISABLED_PATHS` lists the closed routes.
- bd9baba: Fix the first-account race: two sign-ups at the same moment could both pass the "only the first person" check and both become owners of the install. Sign-ups now run one at a time under a Postgres advisory lock, held on one connection from before the check until the user is inserted, across every web process. `@backcast/db` adds `advisoryLock` and `SIGN_UP_LOCK_KEY`; `createAuth` returns `serializeSignUp`, and a sign-up outside it is refused.

### Patch Changes

- Updated dependencies [31fe64a]
- Updated dependencies [cca33f5]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [31fe64a]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [16394ba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
  - @backcast/db@0.4.0

## 0.3.0

### Minor Changes

- 11f5b5d: Add sign-in and sign-up pages (email and password, on Better Auth) and a session guard for the app. Signed-out visitors to any app page go to sign-in and come back to the page they asked for. The first account sets up the install; after that, sign-up explains that it's by invitation. The menu shows who is signed in and has a sign-out button. `createAuth` takes `plugins` (the web app passes Better Auth's `nextCookies` so server actions set the session cookie), and `@backcast/ui` gains `Input`, `Field` and `Alert`.

### Patch Changes

- Updated dependencies [d44e9bd]
- Updated dependencies [ec9611e]
- Updated dependencies [f87924a]
- Updated dependencies [61adaa6]
- Updated dependencies [da28ae6]
- Updated dependencies [d1b1129]
- Updated dependencies [4876984]
- Updated dependencies [37f18af]
- Updated dependencies [e43460f]
- Updated dependencies [f6ce5f9]
- Updated dependencies [b971654]
  - @backcast/db@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [fb43ca4]
- Updated dependencies [72b5934]
- Updated dependencies [21b5eb9]
- Updated dependencies [3d5b631]
- Updated dependencies [17f2f1b]
- Updated dependencies [103cb2d]
- Updated dependencies [b15c921]
- Updated dependencies [260fdc5]
  - @backcast/db@0.2.0

## 0.1.0

### Minor Changes

- c400222: Sign-in with email and password through Better Auth. The first person on an install can sign up; later people join by invitation. Self-hosters must set BACKCAST_AUTH_SECRET (see docker/.env.example).

### Patch Changes

- Updated dependencies [c400222]
- Updated dependencies [0cdb166]
- Updated dependencies [8f31b71]
- Updated dependencies [966e7f8]
- Updated dependencies [4535c7e]
  - @backcast/db@0.1.0
