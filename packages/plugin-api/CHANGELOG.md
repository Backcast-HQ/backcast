# @backcast/plugin-api

## 0.24.0

### Minor Changes

- 649e5c1: **Send feedback** is in every workspace's menu. On a self-hosted install it opens a new issue on
  GitHub, with nothing filled in. A host can take it on a page of its own with the `feedback` service,
  which is told the page, brand, report and release the person was on, and nothing else.
- 43c7476: A host's own pages on the shared host can ask `GET /api/signed-in` who is signed in. Unlike Better
  Auth's `get-session`, it knows someone their organization's identity provider signed in, and says which
  workspace that sign-in opens. A provider's sign-in also comes back to such a page when it began there.

### Patch Changes

- Updated dependencies [779be2e]
- Updated dependencies [b1ab2a7]
- Updated dependencies [2402471]
- Updated dependencies [9834cbf]
- Updated dependencies [96feb00]
  - @backcast/auth@0.24.0
  - @backcast/db@0.24.0
  - @backcast/semantic@0.24.0
  - @backcast/branding@0.24.0

## 0.23.0

### Minor Changes

- 2d78388: A plugin can read many brands at once. `core.query.run` gives one answer per brand the member named
  can see, in one currency if asked, with each ratio's parts and whether a metric may be totaled.
  `core.goals.progress` gives each brand's targets with the pace its own page shows.
- 0c65fc2: A host's plugin can serve a workspace on a domain of its own (CR-27, ADR 0063). `customHost` says
  whose domain a host is: it then opens that workspace's share links and no other's, and its pages.
  `customOrigin` puts the workspace's share links, invitations, connection alerts and the links in a
  plugin's email on the domain, and an unsubscribe link in it opens there. With no plugin, or for a host
  no plugin knows, nothing changes.
- ae6da7b: A host's plugin can put its own name, logo and footer around share links and the app as a client
  sees it, and take "Powered by Backcast" off, with the `frame` host service (CR-27, ADR 0063). The
  logo is fetched, checked and served by Backcast. With no plugin, both look as before.
- d12d462: A host can turn on an audit log per workspace (CR-29, ADR 0061). The new `auditLog` host service says
  which workspaces keep one, `core.audit.list` reads it a page at a time and `core.audit.prune` deletes
  what's older than the host keeps. `@backcast/db` exports the same read as `listAuditEvents(tx,
filter)`, and `AUDIT_ACTIONS`, the list of actions. Migration 0119 adds `audit_events`, which the app
  can add to and read, never change or delete. With no plugin, nothing is recorded.
- 5e1ab64: A host's plugin can register SAML identity providers for a workspace with `core.sso.register` and
  `core.sso.remove`, in the web app and the worker (CR-30, ADR 0064). Nothing signs in through one yet.
  Migration 0127 adds `sso_providers` and `sso_domains`.
- 358afe5: A host's plugin can require a workspace's members to sign in through its identity provider, with the
  `requireSso` host service (CR-30, ADR 0064). It holds for people already signed in. Owners keep their
  password, and API and MCP keys go on working.
- 796f1cf: People can sign in through a workspace's SAML identity provider, where a host's plugin offers it with
  the `sso` host service (CR-30, ADR 0064). Sign-in then asks for an email address first. A provider
  only ever opens its own workspace. With no plugin, signing in looks and works as before. Migration
  0128 adds `sso_requests`, `membership_departures` and `users.made_by_provider`, and lets a sign-in held
  to one workspace come from a provider.

  Someone who leaves a workspace, or is removed, can only come back by invitation, and someone invited
  gets their latest invitation's role and brands, or none if it ran out or was withdrawn. An account with
  a way in of its own is signed in to once before a provider's sign-in joins it, and a browser signed in as someone else is
  asked before it switches accounts.

- bee1252: Give a person some of a workspace's brands, or invite someone you report to as a client, where a host plugin's new `memberScopes` service offers it. Owners change both under **Change access…** on the Members page, which revokes the keys and links the person made that then open more than they can. With no plugin the page looks as it did.
- e2dad9c: Plugins can email people outside a workspace: up to 20 addresses at a time, in a brand's logo and accent, with a sender's name, a reply address and one PDF. Every copy has its own unsubscribe link, sends are limited per address, workspace and install, and the core keeps no address.
- 98c3da3: Plugins can read a published report's values as plain data with `core.reports.run`: every page's modules with their titles, metrics, rows, comparisons and changes, as a share link's reader sees them.
- e375ad7: Plugins can ask for a written summary of a published report (`core.ai.summarize`), with the workspace's own model and limits. It's always a draft: every number is checked against a fresh run of the report, and those that don't trace come back named for whoever approves it. Run `backcast migrate` (0124). The worker calls the model too, so set `BACKCAST_AI_EGRESS_ALLOW` there as on the web app (Compose and the quick start already do); it won't start on an entry it can't read.
- 085fdbf: Plugins can list a workspace's published reports (`core.reports.published`) and make and revoke share links to them (`core.shareLinks`). A plugin's link shows on the report's page with the plugin's name, where owners and admins copy or revoke it like any other. Run `backcast migrate` (0120).
- e3bccf7: A plugin can show every brand's Overview side by side. `core.query.portfolio`, and `portfolioRows`
  in `@backcast/semantic`, give a row per brand the member can see: its headline numbers, each naming
  its one source and equal to the brand's own page, its running targets with their pace, and what's
  missing for want of an exchange rate.
- 26ae5ec: A host can say how many syncs a workspace may run at once. The new optional `syncConcurrency` host
  service answers a whole number from 1 to 10, for scheduled syncs and for the syncs and backfills
  people start. The number is cut to three for each running worker, so one workspace leaves a slot for
  others. With no plugin, or when the service fails, it's two, as before.

### Patch Changes

- 4a5b411: A `client` role for people a team reports to (migration 0123): read-only, always held to some brands, and refused by every page and action that doesn't let clients in. A client sees their brands' Overview, published reports and social posts, with shared targets and notes only. A plugin's email to `members` goes to the team and never to clients, its `replyTo` can't be a client's address, and `core.query` and `core.goals` give a client their own brands with shared targets, whatever is asked for. Nothing in the app gives the role yet.
- cd3c8cb: A Google or Microsoft sign-in for an address that already has an account can be held, for fifteen
  minutes and in the one browser, until the person enters the account's password or shows the address is
  theirs (ADR 0065). Off until the page for it is there. Better Auth's own routes for linking and
  unlinking a provider, changing an address and resetting a password answer 404, and a sign-in that was
  under way when the way in it used was taken away gets no session.

  A Microsoft account whose address Microsoft doesn't vouch for no longer makes an account by itself,
  whatever a plugin's `auth.allowSocialSignUp` says: the rule is asked only once the address is proven,
  so its `emailVerified` is always true. An address from a provider that lowercasing would turn into
  another one is refused.

- Updated dependencies [1783de2]
- Updated dependencies [ee707be]
- Updated dependencies [4a5b411]
- Updated dependencies [2d78388]
- Updated dependencies [0c65fc2]
- Updated dependencies [ae6da7b]
- Updated dependencies [1e9b91a]
- Updated dependencies [b3e8880]
- Updated dependencies [5b3e8b9]
- Updated dependencies [d12d462]
- Updated dependencies [57cb494]
- Updated dependencies [5e1ab64]
- Updated dependencies [7cc0e80]
- Updated dependencies [796f1cf]
- Updated dependencies [0dcaaf1]
- Updated dependencies [eeb4712]
- Updated dependencies [27aa587]
- Updated dependencies [bee1252]
- Updated dependencies [e2dad9c]
- Updated dependencies [98c3da3]
- Updated dependencies [e375ad7]
- Updated dependencies [085fdbf]
- Updated dependencies [e3bccf7]
- Updated dependencies [4d4300f]
- Updated dependencies [8bb504e]
- Updated dependencies [0105835]
- Updated dependencies [349da19]
- Updated dependencies [af6e5b1]
- Updated dependencies [cd3c8cb]
- Updated dependencies [42d014f]
- Updated dependencies [f9ccffb]
- Updated dependencies [26ae5ec]
- Updated dependencies [cad34a6]
  - @backcast/branding@0.23.0
  - @backcast/db@0.23.0
  - @backcast/semantic@0.23.0
  - @backcast/auth@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [032f73d]
- Updated dependencies [b6deed7]
- Updated dependencies [1233dfb]
- Updated dependencies [c02e2d0]
- Updated dependencies [8e8d5b8]
- Updated dependencies [2a4fbf3]
  - @backcast/db@0.22.0
  - @backcast/auth@0.22.0
  - @backcast/branding@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [3edd1c7]
- Updated dependencies [6266fb6]
- Updated dependencies [30b88a9]
  - @backcast/db@0.21.0
  - @backcast/auth@0.21.0
  - @backcast/branding@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [bf17c0d]
- Updated dependencies [5f697dc]
- Updated dependencies [de98539]
- Updated dependencies [b1e32bd]
- Updated dependencies [01965bf]
- Updated dependencies [5afe453]
- Updated dependencies [1537002]
- Updated dependencies [2134693]
- Updated dependencies [ce96a1d]
  - @backcast/db@0.20.0
  - @backcast/auth@0.20.0
  - @backcast/branding@0.20.0

## 0.19.0

### Minor Changes

- 1b85b5b: A plugin can refuse a session that can make changes just before it starts, with the new `allowOperateAsWrite` host service (cloud request CR-23). The core asks it after recording the session, so a plugin that ends running sessions when an owner turns changes off can't miss one.
- 44c3fd2: Plugins can send email through the install's own email setup with `core.mail.send` (cloud request CR-22): to a workspace's owners, its members or one member, in the core's layout, within hourly limits per kind, with every send recorded and listed by `core.mail.sent`.

### Patch Changes

- Updated dependencies [67fd1f8]
- Updated dependencies [071f0ff]
- Updated dependencies [1b85b5b]
- Updated dependencies [44c3fd2]
- Updated dependencies [c5d13dc]
- Updated dependencies [dd29922]
- Updated dependencies [144cb22]
  - @backcast/db@0.19.0
  - @backcast/auth@0.19.0
  - @backcast/branding@0.19.0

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
- Updated dependencies [aec9c9b]
- Updated dependencies [d5410a8]
- Updated dependencies [86636bc]
- Updated dependencies [a81f95d]
- Updated dependencies [036e1da]
  - @backcast/db@0.18.0
  - @backcast/auth@0.18.0
  - @backcast/branding@0.18.0

## 0.17.0

### Patch Changes

- Updated dependencies [a498410]
- Updated dependencies [b2947a5]
- Updated dependencies [71dba73]
- Updated dependencies [4bb9b53]
- Updated dependencies [0bae06c]
- Updated dependencies [f5aee50]
  - @backcast/db@0.17.0
  - @backcast/auth@0.17.0
  - @backcast/branding@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [5982125]
- Updated dependencies [9101414]
- Updated dependencies [0418167]
- Updated dependencies [aea2c21]
- Updated dependencies [419f12b]
- Updated dependencies [f8b577a]
- Updated dependencies [ef41507]
- Updated dependencies [b2e0378]
- Updated dependencies [a09cf1f]
- Updated dependencies [e913b61]
- Updated dependencies [9a924d1]
- Updated dependencies [41d7329]
- Updated dependencies [1d2db8d]
- Updated dependencies [e8a5fae]
  - @backcast/db@0.16.0
  - @backcast/auth@0.16.0
  - @backcast/branding@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [c6b3a10]
- Updated dependencies [eb20048]
- Updated dependencies [138c7df]
- Updated dependencies [536893e]
- Updated dependencies [3467998]
- Updated dependencies [f08cc25]
- Updated dependencies [4b7d7ba]
- Updated dependencies [41ecdb0]
- Updated dependencies [7e4f378]
- Updated dependencies [2a2f340]
  - @backcast/db@0.15.0
  - @backcast/auth@0.15.0
  - @backcast/branding@0.15.0

## 0.14.0

### Minor Changes

- 73372ad: `@backcast/plugin-api` re-exports a brand's theme derivation from `@backcast/branding`: `brandTheme`, `themeCss`, `tileColors` and `THEME_TOKENS`, with their types. A plugin that draws a brand's colors gets exactly what the brand's pages show, without importing another core package.
- ffb330a: A plugin can resend a verification email or an invitation for a host's support staff, through `core.support` in its `start`: `resendVerification(userId)` and `resendInvitation(workspaceId, invitationId)`. Each sends the same email the app sends, within the same hourly limits, and nothing a customer sends can reach them. An invitation sent again is replaced by a new one, whose link works for seven days; its id comes back as `invitationId`.
- b62c06b: A host plugin can delete a workspace for its own processes, with no signed-in session, through `core.workspaces.deleteWorkspace` and cancel one with `core.workspaces.cancelWorkspaceDeletion` (ADR 0039). Both are offered in the web app and the worker.

### Patch Changes

- 406d3f1: A plugin can start a session as a member (`sessions.operateAs`) from the worker as well as the web app. The link's host comes from the install's settings (`BACKCAST_BASE_URL` and `BACKCAST_WORKSPACE_DOMAIN`), built by `@backcast/core/hosts`, and both processes start a session through one `beginOperateAs`, with the same checks: https except on localhost, the host's `onOperateAs` before the link is returned, and the TTL.
- Updated dependencies [406d3f1]
- Updated dependencies [7c30bcb]
- Updated dependencies [ffb330a]
- Updated dependencies [409e25e]
- Updated dependencies [b62c06b]
- Updated dependencies [7b87162]
- Updated dependencies [290c3f5]
  - @backcast/db@0.14.0
  - @backcast/auth@0.14.0
  - @backcast/branding@0.14.0

## 0.13.0

### Minor Changes

- d57c9a2: Operate as (ADR 0030): a plugin can start a time-limited session as a workspace member, so a host's support staff, or an admin helping a colleague, sees exactly what that member sees.

  - Plugins get `core.sessions`, with `operateAs`, `endOperateAs` and `current`. It's optional on `CoreServices`, so code that builds one still compiles. A new optional host service, `onOperateAs`, hears when each session starts and ends.
  - A session opens from a one-use link that works for 2 minutes, lasts at most 30 minutes, never renews, needs https (except on localhost), and leaves the member's own sign-in alone. Migration 0059 stores sessions, keeping only hashes of the link's and the session cookie's tokens.
  - A session is read only unless the plugin asks for `write`, and even then the server allows only a listed set of changes to a brand's setup and reports. It refuses changes to members and roles, API keys, connection credentials, sharing and billing, adding brands, backfills, deletes, and the member's own settings.
  - Every page shows a banner that can't be closed, with **End session**, and hides the host's own links. Logs scrub a link's token from its path.

### Patch Changes

- 3781002: A host's `workspaceLinks` can give each link an `icon` from a fixed set (`HOST_LINK_ICONS`): account, billing, plan, help, support, docs, settings, chart, mail or external. The menu shows it before the link's label, in the style of its own items. A link without an icon, or with a name outside the set, shows as before.
- d75bee8: The `reportTemplates` documentation now says that a locked host report template is offered, marked as locked, as it has been since v0.11.0. Only a locked page is left out.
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
  - @backcast/auth@0.13.0

## 0.12.0

### Patch Changes

- Updated dependencies [b325694]
- Updated dependencies [98bb177]
- Updated dependencies [7c4c407]
- Updated dependencies [282735f]
  - @backcast/db@0.12.0
  - @backcast/auth@0.12.0

## 0.11.0

### Minor Changes

- df4016b: A host can offer report templates through the new `reportTemplates` service. They're checked like the workspace's own templates, listed after them under the host's library name in New report and Add tab, and left out if the host fails or takes longer than two seconds.
- 03a030b: A plugin's `start(core)` runs when the web app and each worker start, with `core.reports` bound to that plugin: it lists the reports made from its templates and proposes their new versions, one workspace at a time.
- 943f60d: Reports made from a host's report template remember it, and a locked one keeps to it: the builder offers only the name and the controls' starting values, and owners and admins can Detach it. `hostServiceOwners` names the plugin behind each host service.
- bbdd92e: Sign-in limits now hold across several web replicas. Sign-in and sign-up attempts per address, failed sign-ins per account and confirmation emails count in a new `rate_limits` table, so two replicas behind a load balancer no longer give each visitor twice the allowance. The limits themselves are unchanged. Keys are stored as an HMAC made with `BACKCAST_AUTH_SECRET`, never as an address or email, and ended windows are deleted as new attempts arrive. Without a database the counts stay in memory, as before. A host plugin can count somewhere else with the new `rateLimiter` host service. Share link pages are still limited per process.

  Upgrade: a new migration, 0048, which the `migrate` step applies. Nothing else to do.

### Patch Changes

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
  - @backcast/auth@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [95b4a4f]
- Updated dependencies [2991a2e]
- Updated dependencies [5d6f9b8]
- Updated dependencies [6cc9317]
- Updated dependencies [a5deccd]
- Updated dependencies [c15f87f]
  - @backcast/db@0.10.0
  - @backcast/auth@0.10.0

## 0.9.0

### Minor Changes

- aa69722: Two optional host services: `brandAllowance`, asked under a lock on the workspace before a brand is added, whose refusal shows its reason and link on the form; and `workspaceLinks`, which adds a host's links to the workspace's menu by role. A self-hosted install with no plugins works as before.
- dd72675: An optional `workspaceAccess` host service lets a hosted deployment make a workspace read only. Its pages and the read API keep working, changes are refused with the host's message, a banner shows it, and scheduled syncs pause. Members can still leave. `GET /api/auth/get-session` is now a documented contract for a host's own pages. A self-hosted install with no plugins works as before.

### Patch Changes

- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/db@0.9.0
  - @backcast/auth@0.9.0

## 0.8.0

### Minor Changes

- f465b38: With workspace subdomains on, invitation and connection-alert emails link to the workspace's own host, and a workspace can't take the shared host's label as its address. A new optional `slugPolicy` host service lets a host add its own rules for workspace addresses. Without the setting or a plugin nothing changes.

### Patch Changes

- Updated dependencies [23d77e4]
- Updated dependencies [3203efd]
  - @backcast/auth@0.8.0
  - @backcast/db@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0
  - @backcast/auth@0.7.0

## 0.6.0

### Minor Changes

- 4927ea3: Plugins can now register with the core. `@backcast/plugin-api` exports `definePlugin` and the first host services, both optional: a master keyring in place of `BACKCAST_MASTER_KEY`, and a sign-up policy in place of "first person, then invited". The web app and the worker read their plugins from the new `@backcast/plugins` package, which is empty in the core, and refuse to start if two plugins set the same service. A self-hosted install has no plugins and behaves as before.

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
  - @backcast/auth@0.6.0

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
