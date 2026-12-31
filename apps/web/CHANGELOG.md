# @backcast/web

## 0.24.0

### Minor Changes

- 649e5c1: **Send feedback** is in every workspace's menu. On a self-hosted install it opens a new issue on
  GitHub, with nothing filled in. A host can take it on a page of its own with the `feedback` service,
  which is told the page, brand, report and release the person was on, and nothing else.
- 43c7476: A host's own pages on the shared host can ask `GET /api/signed-in` who is signed in. Unlike Better
  Auth's `get-session`, it knows someone their organization's identity provider signed in, and says which
  workspace that sign-in opens. A provider's sign-in also comes back to such a page when it began there.
- 779be2e: Continue with Google or Microsoft recognizes someone who already has an account (ADR 0065). Where the
  account's address was never confirmed, a page asks for its password once, and both ways work from then
  on. Someone who doesn't remember it goes on without: the account becomes theirs, and the old password
  stops working. Where Microsoft hasn't checked whose the address is, the page asks for the password or
  mails a link, and says the same whether or not there's an account.
- 04613b3: With `BACKCAST_EMAIL_VERIFICATION=on`, the link in the email opens a page that asks for the account's
  password, which confirms the address and signs in (ADR 0065). Opening the link alone confirms nothing.
  Someone who didn't make the account can set a password of their own there instead, which ends the one it
  was made with.
- 2402471: **Forgot your password?** on the sign-in page mails a link that sets a new one (ADR 0065). It gives one
  answer for every address, whether or not it has an account. An account whose address was never
  confirmed becomes its address's owner's: its API keys and share links are listed, to keep the ones
  they know. Someone is told by email when how they sign in changes. Without email, `backcast
reset-password <email>` on the server prints a link.
- 1e53453: **Your account**, at the foot of the menu, lists the ways someone signs in: their password, Google and
  Microsoft (ADR 0065). They can add one, change or remove it, but never the last that works. Changing a
  password asks for the current one, and signs them out everywhere else.

### Patch Changes

- 6438b98: A metric's acronyms keep their capitals in a sentence: a target reads "Stay above 1.40× ad conversion
  ROAS from Meta Ads", where it said "roas". So do names such as ThruPlay and Google Ads.
- de24804: On the pages for signing in and setting a password, a refused form sent before the page had finished
  loading now comes back with the cursor in the field to correct.
- f8d3348: The sign-in page marks the button used last in this browser. Only which button is kept, and only in the
  browser (ADR 0065).
- 6b704a6: A made-up word in an address, such as `?oauth=constructor`, no longer breaks the pages that connect a
  platform.
- 9834cbf: Someone whose organization's sign-in asks them to sign in to their own account first, and who forgot its
  password or never made it, can set a new one from that page and is brought back to their organization's
  sign-in after (ADR 0064, 0065). A new password also ends an identity provider's answer that hasn't been
  used yet.
- 0992fff: The server side of asking for a new password, and the emails about how someone signs in (ADR 0065).
  Every address gets one answer, before anything is looked up. A change to how someone signs in is written to their workspaces' audit logs, where a host keeps
  one.
- 0cd5ee7: A message that comes up under a pointer that isn't moving now closes by itself. It used to stay, over
  whatever button was behind it, until the pointer moved away.
- Updated dependencies [6438b98]
- Updated dependencies [649e5c1]
- Updated dependencies [43c7476]
- Updated dependencies [779be2e]
- Updated dependencies [b1ab2a7]
- Updated dependencies [2402471]
- Updated dependencies [9834cbf]
- Updated dependencies [96feb00]
- Updated dependencies [0cd5ee7]
  - @backcast/report-run@0.24.0
  - @backcast/plugin-api@0.24.0
  - @backcast/auth@0.24.0
  - @backcast/db@0.24.0
  - @backcast/ui@0.24.0
  - @backcast/plugins@0.24.0
  - @backcast/demo@0.24.0
  - @backcast/goals@0.24.0
  - @backcast/semantic@0.24.0
  - @backcast/warehouse@0.24.0
  - @backcast/connector-facebook-pages@0.24.0
  - @backcast/connector-ga4@0.24.0
  - @backcast/connector-gsc@0.24.0
  - @backcast/connector-hubspot@0.24.0
  - @backcast/connector-instagram@0.24.0
  - @backcast/connector-klaviyo@0.24.0
  - @backcast/connector-linkedin-pages@0.24.0
  - @backcast/connector-mailchimp@0.24.0
  - @backcast/connector-merchant-center@0.24.0
  - @backcast/connector-pinterest@0.24.0
  - @backcast/connector-tiktok@0.24.0
  - @backcast/connector-youtube@0.24.0
  - @backcast/ai@0.24.0
  - @backcast/branding@0.24.0
  - @backcast/connectors-sdk@0.24.0
  - @backcast/connector-adroll@0.24.0
  - @backcast/connector-amazon-ads@0.24.0
  - @backcast/connector-attentive@0.24.0
  - @backcast/connector-callrail@0.24.0
  - @backcast/connector-choozle@0.24.0
  - @backcast/connector-criteo@0.24.0
  - @backcast/connector-csv@0.24.0
  - @backcast/connector-google-ads@0.24.0
  - @backcast/connector-http@0.24.0
  - @backcast/connector-impact@0.24.0
  - @backcast/connector-judge-me@0.24.0
  - @backcast/connector-linkedin-ads@0.24.0
  - @backcast/connector-meta-ads@0.24.0
  - @backcast/connector-microsoft-ads@0.24.0
  - @backcast/connector-mntn@0.24.0
  - @backcast/connector-okendo@0.24.0
  - @backcast/connector-omnisend@0.24.0
  - @backcast/connector-pinterest-ads@0.24.0
  - @backcast/connector-recharge@0.24.0
  - @backcast/connector-reddit-ads@0.24.0
  - @backcast/connector-semrush@0.24.0
  - @backcast/connector-sheets@0.24.0
  - @backcast/connector-shopify@0.24.0
  - @backcast/connector-skio@0.24.0
  - @backcast/connector-snapchat-ads@0.24.0
  - @backcast/connector-tiktok-ads@0.24.0
  - @backcast/connector-yotpo@0.24.0
  - @backcast/core@0.24.0
  - @backcast/reporting@0.24.0

## 0.23.0

### Minor Changes

- 0c65fc2: A host's plugin can serve a workspace on a domain of its own (CR-27, ADR 0063). `customHost` says
  whose domain a host is: it then opens that workspace's share links and no other's, and its pages.
  `customOrigin` puts the workspace's share links, invitations, connection alerts and the links in a
  plugin's email on the domain, and an unsubscribe link in it opens there. With no plugin, or for a host
  no plugin knows, nothing changes.
- ae6da7b: A host's plugin can put its own name, logo and footer around share links and the app as a client
  sees it, and take "Powered by Backcast" off, with the `frame` host service (CR-27, ADR 0063). The
  logo is fetched, checked and served by Backcast. With no plugin, both look as before.
- 1e9b91a: People can sign in on a workspace's custom domain (CR-27, ADR 0063): they sign in on the shared host
  and come back with a one-use token that works for two minutes, in that browser, on that domain. The
  sign-in opens that workspace alone, and signing out on either host ends both. Migration 0126 adds
  `session_handoffs`.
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
- e1843ed: A share link opened with `?print=1` is laid out for a renderer to print: every page in order, in light colors, with the brand's logo and no controls, and `data-ready="true"` on the page's body once every chart has drawn. It also loads at the web app's address inside your own network when the public address is https. A chart whose code can't load now says so instead of staying blank.
- cad34a6: Unsubscribe links for email a plugin sends to people outside a workspace: a page with one button that needs no account, and one-click unsubscribing from mail programs. Run `backcast migrate` (0121).

### Patch Changes

- 01e8b42: The assistant's open panel no longer covers the page: from 1280px the page makes room beside it, and
  on a narrower screen a control reached from the keyboard scrolls to above it.
- 0d0b369: The Social posts chart, and the chart on brand report links, have **Show as a table** under them. A
  report chart's table also has the compared period's numbers, and a chart's name for screen readers
  says what it shows once, with its days.
- 1783de2: The outlines of fields and buttons are easier to see, in light and dark, and a few chart colors are
  slightly deeper.
- 0d0b369: Flag markers under a chart never overlap: days too close to tap apart always share one.
- 2337d25: A button waiting on its answer keeps keyboard focus and refuses a second press, and a form that's
  refused moves focus to the field to fix.
- 406782e: Backcast has its own not-found and error pages, in your theme and with a way back. Inside a
  workspace they keep its menu.
- 406782e: A browser tab names the brand or workspace it's on, such as "Overview · Acme · Backcast", so tabs for
  two brands no longer look the same.
- f9b9e49: A form or question that opens in place takes keyboard focus and gives it back when it closes, and
  removing something moves focus to what's beside it.
- f336a9b: Adding a target, an engagement, a platform app and the like always says whether it worked, even when
  the form had closed or the page had refreshed before the answer came. When there's no answer at all,
  the form says so and keeps what you typed, instead of the page being replaced by an error.
- 77236c8: The assistant works with workspace subdomains (`BACKCAST_WORKSPACE_DOMAIN`). Its calls were sent on to the shared host, which refused them as coming from another site.
- ee707be: A membership or an invitation can give some of a workspace's brands instead of all of them (migration 0122). Row level security holds every table a brand owns, the warehouse included, to the member's brands, and shows none if their scope is ever missing. Nothing in the app sets one yet: everyone keeps every brand.

  An API key, share link or invitation made at the moment its maker was removed from the workspace could survive the removal and keep working. Removing someone now waits for what they're making and revokes it too, and changes to a workspace's people take their locks in one order, so accepting an invitation can't make one fail.

- 4a5b411: A `client` role for people a team reports to (migration 0123): read-only, always held to some brands, and refused by every page and action that doesn't let clients in. A client sees their brands' Overview, published reports and social posts, with shared targets and notes only. A plugin's email to `members` goes to the team and never to clients, its `replyTo` can't be a client's address, and `core.query` and `core.goals` give a client their own brands with shared targets, whatever is asked for. Nothing in the app gives the role yet.
- 6088d6f: Syncing, backfilling and removing a connection, accepting a held check's deletions, and saving a
  connection's conversion metric or SEO settings say so in one place, naming the connection. When a
  sync can't be queued you can try again from there. Forms for adding a connection keep what you
  typed when the answer never comes.
- 2d78388: A plugin can read many brands at once. `core.query.run` gives one answer per brand the member named
  can see, in one currency if asked, with each ratio's parts and whether a metric may be totaled.
  `core.goals.progress` gives each brand's targets with the pace its own page shows.
- 1e9b91a: The web app refuses a request whose request line names a different host than its `Host` header
  (ADR 0063).
- b3e8880: A sign-in that opens one workspace on one host and nothing else of the person's (ADR 0063), for
  custom domains. Nothing starts one yet. Migration 0125 adds `workspace_sessions`.
- 5b3e8b9: Where a host turns the audit log on (CR-29, ADR 0061), changes to a workspace are recorded with who
  made them, in the same transaction: members, invitations and roles, connections and logins, published
  and deleted reports, share links, API keys, brands, and workspace, MCP and AI settings.
- d12d462: A host can turn on an audit log per workspace (CR-29, ADR 0061). The new `auditLog` host service says
  which workspaces keep one, `core.audit.list` reads it a page at a time and `core.audit.prune` deletes
  what's older than the host keeps. `@backcast/db` exports the same read as `listAuditEvents(tx,
filter)`, and `AUDIT_ACTIONS`, the list of actions. Migration 0119 adds `audit_events`, which the app
  can add to and read, never change or delete. With no plugin, nothing is recorded.
- 57cb494: Where a host turns the audit log on (CR-29, ADR 0061), it also records sign-ins, sign-outs and failed
  sign-ins in every workspace the account is a member of, with the IP address (behind a trusted proxy)
  and browser, and the start, opening and end of sessions as a member. `createAuth` takes `onSession`,
  told when someone signs in or out.
- 5e1ab64: A host's plugin can register SAML identity providers for a workspace with `core.sso.register` and
  `core.sso.remove`, in the web app and the worker (CR-30, ADR 0064). Nothing signs in through one yet.
  Migration 0127 adds `sso_providers` and `sso_domains`.
- 21555b9: The Social posts page no longer shows an error when someone deletes the field it sorts posts by while
  it loads.
- ec9ca31: Every change to a field, lookup, custom metric or picked field says what it did, including the ones
  that said nothing, such as turning a field off or removing it. A change that's refused says why
  without closing the question you'd answered.
- a83ae71: Changes to engagements, efforts and targets say which one changed. Scheduling and canceling a
  workspace's deletion say so on the page that follows. Creating a workspace or a brand, and changing
  a brand's name, theme or logo, keep what you typed when they're refused or the answer never comes.
- eeb4712: A very long value can no longer slow down the patterns that clean up numbers, web addresses and order attribution. The one that mattered most checks an order's landing page for email addresses, since anyone who visits a store can choose that address.
- 27aa587: The assistant's tools read as the person asking, held to the brands their membership gives, instead of as the workspace. `portfolioRows` refuses a transaction that wasn't opened with `withMember` for the user it names. A lookup shared by the whole workspace lists only the entries for values the brand has, to someone who can't see every brand, and the Posts tab offers only lookups on the brand's own sources.
- 928e5d4: The custom metric builder lists each of your own custom metrics once. Each one was in the menus twice.
- 1d015b9: Adding, changing and deleting a note, setting a post's category, discarding an AI draft, deleting a
  conversation with the assistant, and choosing which conversion actions count all say what happened in
  the same place as everything else, instead of small gray text that was easy to miss, or nothing.
- fd7cd51: Changing someone's role or access, removing them, leaving a workspace and revoking a share link say
  what happened in one place, naming who or what. Copying a key, a link or a setup says so there too.
- e2dad9c: Plugins can email people outside a workspace: up to 20 addresses at a time, in a brand's logo and accent, with a sender's name, a reply address and one PDF. Every copy has its own unsubscribe link, sends are limited per address, workspace and install, and the core keeps no address.
- 98c3da3: Plugins can read a published report's values as plain data with `core.reports.run`: every page's modules with their titles, metrics, rows, comparisons and changes, as a share link's reader sees them.
- e375ad7: Plugins can ask for a written summary of a published report (`core.ai.summarize`), with the workspace's own model and limits. It's always a draft: every number is checked against a fresh run of the report, and those that don't trace come back named for whoever approves it. Run `backcast migrate` (0124). The worker calls the model too, so set `BACKCAST_AI_EGRESS_ALLOW` there as on the web app (Compose and the quick start already do); it won't start on an entry it can't read.
- 085fdbf: Plugins can list a workspace's published reports (`core.reports.published`) and make and revoke share links to them (`core.shareLinks`). A plugin's link shows on the report's page with the plugin's name, where owners and admins copy or revoke it like any other. Run `backcast migrate` (0120).
- 8bb504e: Internal: the code that runs a saved report and puts its answers into rows and words moves out of the web app into `@backcast/report-run`, so the worker can use it. Nothing changes on any page.
- 2310d40: Saving, publishing, restoring and discarding a report, and saving, changing or deleting a template,
  say what happened in the same place as everything else. Deleting a report says so on the list it
  takes you back to. If you leave the builder before a save is refused, you're told your last changes
  weren't kept.
- 903a88f: Removing a login, and saving or removing the AI settings, say what happened, and an error on the way
  says so in the dialog instead of replacing the page. Turning MCP on and making a new key keep what
  you picked when they're refused.
- 6319b32: A saved report's share link now shows the brand's logo and wears its accent color, as links to a brand's Overview already did.
- 0105835: Only owners and admins share a note, or change or delete a shared one, as with shared targets and share links: a shared note shows to anyone the brand reports to. Members still write, change and delete internal notes. Notes members shared before this stay shared.
- 349da19: How a target is doing, how a metric is named, and which sources a brand's Overview reads now live in
  the semantic layer, where every reader can use them. Nothing on a page changes.
- 8551c3d: **Show all posts** on Social posts works as soon as it shows, before the page's scripts have loaded.
- 2aeed3b: On "Switch accounts?", the button waits until the page has loaded. Pressed sooner, it failed the sign-in.
- f154ab2: Turning a connection, a connector or your connection emails on or off, revoking an API key or an
  invitation, turning MCP off, and adding or removing a brand's sales or leads now say what happened.
  When you can't, or it didn't work, they say why instead of showing an error page or nothing.
- 26ae5ec: A host can say how many syncs a workspace may run at once. The new optional `syncConcurrency` host
  service answers a whole number from 1 to 10, for scheduled syncs and for the syncs and backfills
  people start. The number is cut to three for each running worker, so one workspace leaves a slot for
  others. With no plugin, or when the service fails, it's two, as before.
- 6b575a9: Google Sheets connections have a size limit, as CSV files do: 50 MB a tab. Sheets and CSV files can also hold up to 100,000 different rows (day and text values) in any 90 days. Connecting a table past a limit says which one and what to do. If a connected table grows past it, its sync stops and the data already loaded stays.
- 25144e3: The message that says something was done has a close button, stays while the pointer or keyboard
  focus is on it, and shows beside others instead of replacing them. An open dialog no longer hides it,
  and it never covers the assistant's button or the control you're on. It can say something didn't work,
  too: that one stays until it's closed.
- Updated dependencies [1783de2]
- Updated dependencies [2337d25]
- Updated dependencies [f9b9e49]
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
- Updated dependencies [358afe5]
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
- Updated dependencies [e1843ed]
- Updated dependencies [0105835]
- Updated dependencies [349da19]
- Updated dependencies [af6e5b1]
- Updated dependencies [cd3c8cb]
- Updated dependencies [42d014f]
- Updated dependencies [f9ccffb]
- Updated dependencies [26ae5ec]
- Updated dependencies [6b575a9]
- Updated dependencies [25144e3]
- Updated dependencies [25c5278]
- Updated dependencies [cad34a6]
  - @backcast/ui@0.23.0
  - @backcast/branding@0.23.0
  - @backcast/db@0.23.0
  - @backcast/plugin-api@0.23.0
  - @backcast/semantic@0.23.0
  - @backcast/auth@0.23.0
  - @backcast/connector-csv@0.23.0
  - @backcast/connector-ga4@0.23.0
  - @backcast/connector-gsc@0.23.0
  - @backcast/connector-klaviyo@0.23.0
  - @backcast/connector-merchant-center@0.23.0
  - @backcast/connector-shopify@0.23.0
  - @backcast/core@0.23.0
  - @backcast/report-run@0.23.0
  - @backcast/ai@0.23.0
  - @backcast/reporting@0.23.0
  - @backcast/connector-sheets@0.23.0
  - @backcast/connectors-sdk@0.23.0
  - @backcast/demo@0.23.0
  - @backcast/goals@0.23.0
  - @backcast/warehouse@0.23.0
  - @backcast/plugins@0.23.0
  - @backcast/connector-http@0.23.0
  - @backcast/connector-adroll@0.23.0
  - @backcast/connector-amazon-ads@0.23.0
  - @backcast/connector-attentive@0.23.0
  - @backcast/connector-callrail@0.23.0
  - @backcast/connector-choozle@0.23.0
  - @backcast/connector-criteo@0.23.0
  - @backcast/connector-facebook-pages@0.23.0
  - @backcast/connector-google-ads@0.23.0
  - @backcast/connector-hubspot@0.23.0
  - @backcast/connector-impact@0.23.0
  - @backcast/connector-instagram@0.23.0
  - @backcast/connector-judge-me@0.23.0
  - @backcast/connector-linkedin-ads@0.23.0
  - @backcast/connector-linkedin-pages@0.23.0
  - @backcast/connector-mailchimp@0.23.0
  - @backcast/connector-meta-ads@0.23.0
  - @backcast/connector-microsoft-ads@0.23.0
  - @backcast/connector-mntn@0.23.0
  - @backcast/connector-okendo@0.23.0
  - @backcast/connector-omnisend@0.23.0
  - @backcast/connector-pinterest@0.23.0
  - @backcast/connector-pinterest-ads@0.23.0
  - @backcast/connector-recharge@0.23.0
  - @backcast/connector-reddit-ads@0.23.0
  - @backcast/connector-semrush@0.23.0
  - @backcast/connector-skio@0.23.0
  - @backcast/connector-snapchat-ads@0.23.0
  - @backcast/connector-tiktok@0.23.0
  - @backcast/connector-tiktok-ads@0.23.0
  - @backcast/connector-yotpo@0.23.0
  - @backcast/connector-youtube@0.23.0

## 0.22.0

### Minor Changes

- cd005b4: AI base URLs reach public addresses only, unless the operator lists addresses on the server's own
  network in `BACKCAST_AI_EGRESS_ALLOW`: comma-separated `host:port` entries, and IP addresses or CIDR
  ranges with an optional port, such as `host.docker.internal:11434`. `BACKCAST_AI_PRIVATE_URLS` is
  removed. A base URL the server may not reach gets one message on the settings form, saying the
  operator must add it there. The quick start image allows Ollama's and LM Studio's default local
  ports; Compose allows nothing by default. The connector SDK exports `parseAddressRange`, the parser
  `BACKCAST_EGRESS_ALLOW` uses.

  Upgrade: if a workspace uses a model on your own network (Ollama, LM Studio, a server on your LAN),
  set `BACKCAST_AI_EGRESS_ALLOW` on the web app to its host and port, such as
  `host.docker.internal:11434` or `ollama:11434`, before you start the new version, or its assistant
  stops answering. Remove `BACKCAST_AI_PRIVATE_URLS` from your `.env`; it's ignored.

  Security: AI base URLs no longer reach private and loopback addresses by default.

- 8e8d5b8: A new install's first account now needs a one-time setup code. Until now whoever reached the sign-up page first became the owner, and a public domain shows up in certificate logs minutes after it gets a certificate, so a scanner could claim an install before its operator. While there are no accounts, the web app prints a fresh code to its log each time it starts (`docker compose logs web`, or the quick start's own output), keeps only a hash of it, and the sign-up page asks for it. It works once, and stops working when the first account exists; restart the web app to print a new one. Invitations work as before, and a plugin's own sign-up rule replaces the code along with the rest of the core's rule.

### Patch Changes

- 032f73d: Refuse a master key that is malformed, a repeated byte or encoded text, and check it when the web app starts rather than on first use.
- 1233dfb: Only owners and admins publish reports, delete a report someone else made or one that's been published, save templates, and make or revoke share links. Members still make and edit report drafts and delete their own unpublished ones; the role is checked in the same transaction as each change, and the builder and report page hide what a member can't do and say who can. The Member role's description now says what members can do.
- c02e2d0: Removing a member, or leaving a workspace, now revokes everything that person made there that works without their sign-in: their API keys (the MCP key too), their share links, and the invitations they sent that haven't been accepted. Before, those kept working after the person was gone. The revocation happens in the same transaction as the removal and keeps the rows as **Revoked**; the remove and leave confirmations say what will stop working, for example "2 API keys and 3 share links they made will stop working." The Members, API keys, MCP and share links docs say so, and ADRs 0020, 0021 and 0037 record it.

  Upgrade: keys and links made by people who left before this release are not revoked by it; review **Settings > API keys** and each report's **Share links** for ones you no longer want.

- d6cbdb6: Security headers on every response. Pages send a Content-Security-Policy with a fresh nonce per request (scripts run only with it, no other site may frame the app, forms may only lead to this app and the platforms' consent pages), plus `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (share links and operate-as links keep their stricter ones) and a `Permissions-Policy` that turns off device features. Next no longer sends `X-Powered-By`. The bundled Caddy sends `Strict-Transport-Security` and drops its `Server` header; the self-hosting docs say what another reverse proxy should send.

  Upgrade: none with the bundled Caddy. Behind another reverse proxy, send `Strict-Transport-Security` from it.

- 8784dab: Someone guessing passwords can no longer lock an account's owner out when the app can't see client addresses (`BACKCAST_TRUSTED_PROXY_HOPS` unset or `0`, as in the quick start or the image run without Compose). There, failed sign-ins counted against the email alone, so ten wrong passwords locked everyone out of that account for 15 minutes. Now a browser where the account has signed in before gets a device cookie (an HMAC with `BACKCAST_AUTH_SECRET`, bound to that email), and its failed sign-ins count on their own. Browsers that never signed in as the account still share its count. Next gives server actions no socket address, and X-Forwarded-For is still ignored without a trusted proxy.
- 2a4fbf3: The sign-up form no longer tells anyone which email addresses have accounts. Signing up without an invitation's link used to answer "There's already an account with that email" for an address with one and "Sign-up is by invitation only" for any other (or, with `BACKCAST_EMAIL_VERIFICATION` on, "check your email" against the refusal). Now the sign-up rule is asked before the address is looked up, and everyone it refuses sees "Sign-up needs an invitation link. If you already have an account, sign in instead." `@backcast/auth`'s `createAuth` adds `signUpWithPassword`, which the web app's form uses.
- Updated dependencies [cd005b4]
- Updated dependencies [4b5f8ef]
- Updated dependencies [3987cfc]
- Updated dependencies [032f73d]
- Updated dependencies [b6deed7]
- Updated dependencies [1233dfb]
- Updated dependencies [bae0c6b]
- Updated dependencies [c02e2d0]
- Updated dependencies [8e8d5b8]
- Updated dependencies [2a4fbf3]
  - @backcast/ai@0.22.0
  - @backcast/connectors-sdk@0.22.0
  - @backcast/connector-amazon-ads@0.22.0
  - @backcast/db@0.22.0
  - @backcast/core@0.22.0
  - @backcast/auth@0.22.0
  - @backcast/connector-adroll@0.22.0
  - @backcast/connector-attentive@0.22.0
  - @backcast/connector-callrail@0.22.0
  - @backcast/connector-choozle@0.22.0
  - @backcast/connector-criteo@0.22.0
  - @backcast/connector-csv@0.22.0
  - @backcast/connector-facebook-pages@0.22.0
  - @backcast/connector-ga4@0.22.0
  - @backcast/connector-google-ads@0.22.0
  - @backcast/connector-gsc@0.22.0
  - @backcast/connector-http@0.22.0
  - @backcast/connector-hubspot@0.22.0
  - @backcast/connector-impact@0.22.0
  - @backcast/connector-instagram@0.22.0
  - @backcast/connector-judge-me@0.22.0
  - @backcast/connector-klaviyo@0.22.0
  - @backcast/connector-linkedin-ads@0.22.0
  - @backcast/connector-linkedin-pages@0.22.0
  - @backcast/connector-mailchimp@0.22.0
  - @backcast/connector-merchant-center@0.22.0
  - @backcast/connector-meta-ads@0.22.0
  - @backcast/connector-microsoft-ads@0.22.0
  - @backcast/connector-mntn@0.22.0
  - @backcast/connector-okendo@0.22.0
  - @backcast/connector-omnisend@0.22.0
  - @backcast/connector-pinterest@0.22.0
  - @backcast/connector-pinterest-ads@0.22.0
  - @backcast/connector-recharge@0.22.0
  - @backcast/connector-reddit-ads@0.22.0
  - @backcast/connector-semrush@0.22.0
  - @backcast/connector-sheets@0.22.0
  - @backcast/connector-shopify@0.22.0
  - @backcast/connector-skio@0.22.0
  - @backcast/connector-snapchat-ads@0.22.0
  - @backcast/connector-tiktok@0.22.0
  - @backcast/connector-tiktok-ads@0.22.0
  - @backcast/connector-yotpo@0.22.0
  - @backcast/connector-youtube@0.22.0
  - @backcast/demo@0.22.0
  - @backcast/warehouse@0.22.0
  - @backcast/goals@0.22.0
  - @backcast/plugin-api@0.22.0
  - @backcast/semantic@0.22.0
  - @backcast/reporting@0.22.0
  - @backcast/plugins@0.22.0
  - @backcast/branding@0.22.0
  - @backcast/ui@0.22.0

## 0.21.0

### Minor Changes

- 955330a: Connect Attentive, in beta (issue #330, ADR 0055). Paste the brand's SFTP host, username, and password or private key (and, optionally, the server's host key fingerprint) under **Add a connection**; the login's one account is listed to pick, and the connection counts the brand's reporting days and takes its reporting currency. The worker syncs it about every 6 hours. Integrations lists Attentive as a connector, no longer **No API yet**; Postscript stays **No API yet**, linking #331. The docs' connector table marks Attentive Beta, and ADR 0055 records what was built.

  Upgrade: none.

- 0539858: Connect Impact.com, in beta (ADR 0056, issue #336). Paste an Impact API token's account SID and auth token under **Add a connection**; the token's one account is listed to pick, and the connection counts the brand's reporting days. Integrations has an Impact.com row, and lists Awin (#337) and Shopify Collabs (#338) as **No API yet**: Awin's public docs don't show what its transactions return, and no Shopify API reads Collabs' referrals or commissions. The connector table marks Impact.com Beta and explains both.

  Upgrade: none.

- ba13598: Connect Mailchimp, in beta: on a brand's **Connections**, add a connection, pick **Mailchimp**, and paste an API key made in the brand's Mailchimp account. Backcast lists the one account the key reaches, checks it can read the account's campaign reports, and connects it on the brand's reporting days and currency. Integrations gains a Mailchimp row (a key pasted once, no app), and the connector table, the connections how-to and the platform apps how-to list it.

  Upgrade: none.

- e18858f: Connect Omnisend, in beta (issue #339). Paste a brand's Omnisend API key under **Add a connection**; the key's one brand is listed to pick, and the connection counts the brand's reporting days. Integrations has an Omnisend row, and the docs have an Omnisend page and a row in the connector table.

  Upgrade: none.

- 6821dcf: Social posts links Instagram posts (ADR 0054): each one opens the address Meta gave for it, read
  from the account's next sync, as Facebook, LinkedIn and YouTube posts already link from their ids.
  A stored address opens only when it's on the post's own platform (`instagram.com`, and
  `tiktok.com` for TikTok's, once TikTok posts are listed); any other shows no link. The link's
  screen reader text now names the post's platform instead of saying Facebook.

  Upgrade: none. Instagram posts published before the connector's 60-day re-read stay without a link.

- c110064: Connect Yotpo, in beta (ADR 0047, #344): with the store's ID (app key) and API secret, pasted once and sealed like every credential. The connection takes the brand's reporting time zone, so reviews count on the brand's days. The worker syncs it; Integrations gains a Yotpo row for its saved logins, and the docs' connector table lists it.

  Upgrade: none.

- e80ed96: Connect Skio, in beta (ADR 0057, issue #350). Paste a store's Skio API token under **Add a connection**; the token's one store is listed to pick, and the connection counts the brand's reporting days. The setup says plainly that a Skio token can change subscriptions, since Skio has no read-only tokens, and that Backcast only reads with it. Integrations has a Skio row, and the docs have a row in the connector table and on the platform apps page.

  Upgrade: none.

- 35709e3: The Fields page's metric templates gain an SMS group, next to Email (ADR 0058): revenue per SMS delivered and SMS placed order rate, each for Klaviyo and for Omnisend, over that platform's own texts delivered.

  Upgrade: none.

- c9e443d: Integrations lists Tatari as **No API yet**: its public pages mention a Reporting API, an S3 data
  feed and an MCP connector, but its developer portal publishes no endpoints, sign-in or file
  formats, and access to its platform needs Tatari's approval, so there's no public reference to
  build a connector against. The row says why and links to its issue (#354). Until then, a Tatari
  export can come in through the CSV file or Google Sheets connector.

  Upgrade: none.

### Patch Changes

- e4dd7c0: Affiliate metrics (ADR 0056), each Impact.com's own (`affiliate_sales@impact`): `affiliate_actions`, `affiliate_sales` and `affiliate_commission`, which count pending and approved actions and never reversed ones, and the ratios of sums `affiliate_commission_rate` and `affiliate_return_on_commission`. Split them by `affiliate.partner` (a partner's latest name) or `affiliate.state` (`pending` or `approved`). A day the connection synced with no actions reads 0. `affiliate_clicks` and `affiliate_conversion_rate` are in the catalog with no source yet. Affiliate sales are never added to revenue, and commission never to spend or ROAS. The generated metric reference gains an Affiliate page, and the API docs, OpenAPI, and the assistant's and MCP server's tool descriptions name the new breakdowns.

  Upgrade: none.

- Updated dependencies [e4dd7c0]
- Updated dependencies [3edd1c7]
- Updated dependencies [146c5a4]
- Updated dependencies [be3df4b]
- Updated dependencies [a06c053]
- Updated dependencies [bd5c8f5]
- Updated dependencies [429c7ac]
- Updated dependencies [97ddd63]
- Updated dependencies [ee71238]
- Updated dependencies [96a4338]
- Updated dependencies [4dbf516]
- Updated dependencies [6266fb6]
- Updated dependencies [4ca62f7]
- Updated dependencies [da5770a]
- Updated dependencies [0adc04f]
- Updated dependencies [dd09ca9]
- Updated dependencies [30b88a9]
- Updated dependencies [35709e3]
- Updated dependencies [35709e3]
- Updated dependencies [3ab85e6]
  - @backcast/core@0.21.0
  - @backcast/semantic@0.21.0
  - @backcast/db@0.21.0
  - @backcast/warehouse@0.21.0
  - @backcast/connector-attentive@0.21.0
  - @backcast/goals@0.21.0
  - @backcast/connector-csv@0.21.0
  - @backcast/connector-impact@0.21.0
  - @backcast/connector-mailchimp@0.21.0
  - @backcast/connector-omnisend@0.21.0
  - @backcast/connector-instagram@0.21.0
  - @backcast/connector-tiktok@0.21.0
  - @backcast/connector-yotpo@0.21.0
  - @backcast/connector-skio@0.21.0
  - @backcast/ai@0.21.0
  - @backcast/auth@0.21.0
  - @backcast/demo@0.21.0
  - @backcast/reporting@0.21.0
  - @backcast/plugin-api@0.21.0
  - @backcast/connector-facebook-pages@0.21.0
  - @backcast/connector-ga4@0.21.0
  - @backcast/connector-gsc@0.21.0
  - @backcast/connector-hubspot@0.21.0
  - @backcast/connector-klaviyo@0.21.0
  - @backcast/connector-linkedin-pages@0.21.0
  - @backcast/connector-merchant-center@0.21.0
  - @backcast/connector-pinterest@0.21.0
  - @backcast/connector-youtube@0.21.0
  - @backcast/connector-http@0.21.0
  - @backcast/connector-sheets@0.21.0
  - @backcast/plugins@0.21.0
  - @backcast/branding@0.21.0
  - @backcast/connectors-sdk@0.21.0
  - @backcast/connector-adroll@0.21.0
  - @backcast/connector-amazon-ads@0.21.0
  - @backcast/connector-callrail@0.21.0
  - @backcast/connector-choozle@0.21.0
  - @backcast/connector-criteo@0.21.0
  - @backcast/connector-google-ads@0.21.0
  - @backcast/connector-judge-me@0.21.0
  - @backcast/connector-linkedin-ads@0.21.0
  - @backcast/connector-meta-ads@0.21.0
  - @backcast/connector-microsoft-ads@0.21.0
  - @backcast/connector-mntn@0.21.0
  - @backcast/connector-okendo@0.21.0
  - @backcast/connector-pinterest-ads@0.21.0
  - @backcast/connector-recharge@0.21.0
  - @backcast/connector-reddit-ads@0.21.0
  - @backcast/connector-semrush@0.21.0
  - @backcast/connector-shopify@0.21.0
  - @backcast/connector-snapchat-ads@0.21.0
  - @backcast/connector-tiktok-ads@0.21.0
  - @backcast/ui@0.21.0

## 0.20.0

### Minor Changes

- 00f5887: New call and form metrics from CallRail (ADR 0049), each asked for as CallRail's own (`@callrail`): **Calls**, **Answered calls**, **Missed calls**, **Voicemails**, **First-time calls**, **Qualified calls** (what your team marked a good lead), **Call answer rate**, **Call qualified rate**, **Average call duration**, **Call value**, **Form submissions**, **First-time form submissions**, **Qualified form submissions** and **Form submission value**. A day the connection has synced with no calls is 0, and a value no call that day had is no data, never 0. New breakdowns `call.source`, `call.medium`, `call.campaign` (as CallRail reports them, for calls and forms), `call.tracker`, `call.tracker_type` and `form.name`. **Leads** gain CallRail as a second source, `leads@callrail`, from the calls and form submissions a brand chooses, never added to GA4's leads; a custom metric adding the two carries the `attribution_overlap` warning. A brand with CallRail and no GA4 gets `leads@callrail` on its starter Dashboard. Generated metric docs (a Calls and forms page), the API docs and OpenAPI.

  Upgrade: none.

- 5f697dc: CallRail can be connected, in beta (ADR 0049): paste a CallRail user's API key, pick the brand's company from every company the key reaches, and the worker syncs its calls and form submissions on the brand's days, with values in the brand's reporting currency. A key whose user can't use CallRail's API is refused when connecting. On the Conversions page, a brand counting leads with a CallRail connection chooses which calls (every inbound call, first-time callers, answered calls from first-time callers, or calls marked Good lead) and which form submissions (every one, a visitor's first, or those marked Good lead) count as its leads, `leads@callrail`, never added to GA4's. CallRail joins Integrations, the connector table and the docs.

  Upgrade: none.

- f6eacf4: A note can be edited or deleted from a chart (ADR 0053): open its marker, then Edit or Delete
  beside it, as on the Notes page. An edit from a chart keeps where the note shows.
- de98539: Fields can be drafted (ADR 0037). Two kinds of AI draft, `field` and `field_change`, hold a new field of the brand, or new rules, fallback or name for one of its fields, as the field editor saves them. The Fields page opens one above the fields with who drafted it, its summary and its rules in words (a change shows the rules now beside the rules as drafted); **Review and accept** opens the field editor filled in, with its live preview, and **Accept** runs New field's or Save field's own save with every check again. A change to a field someone saved or removed since the draft was made says so and can only be discarded, so it never overwrites their change. A drafted name or value with a number the check couldn't trace keeps Accept off until it's changed or ticked as checked. AI drafts now return the subject they were drafted against. The assistant and MCP tools that make these drafts follow in the next change.

  Upgrade: none.

- 9c0909d: The assistant and MCP keys that can draft can draft fields (ADR 0037). `draft_field` drafts a new field of the brand with its key, label, rules and fallback; `draft_field_change` drafts a new label or fallback, rules replaced by their place, or rules added for one of the brand's fields, never removing anything, and a workspace field only as the brand's own copy. Both are for owners and admins, never in a read-only workspace, checked by running the field editor's own save in a savepoint that's rolled back, and their new names and values are checked for numbers like the summary. The chat's card reads **AI draft · field** or **AI draft · field change** and opens on the Fields page, as does MCP's answer. `PROMPT_VERSION` is `2026-12-20`.

  Upgrade: none.

- 9b183a0: New HTTP request connector, in beta (ADR 0027): daily numbers from a JSON API a team configures itself, without code. A login holds named secrets and the one origin they may go to; the connection's request (method, URL, headers, query, a JSON or form body, the date range in the API's format, days per request, pagination by page, offset, cursor or next URL, and where the records are) refers to them as `{{secret.<name>}}`, so members who see the connection never see a secret. Bearer, Basic, API key and OAuth2 client credentials logins are offered as presets. Every request goes through the egress guard, follows same-origin redirects on GET only, and is bounded in size, pages, requests and time; secrets are redacted from logs, errors, test results and the rows a sync lands.

  An HTTP request connection's metric fields land in `wh.custom_daily` as `custom.` metrics named after their labels, as a sheet's or CSV file's columns do.

  In the app, **Add a connection** offers **HTTP request**: a login form for the API's origin and secrets, then a wizard to build the request, test it (one request, first page, 20 tests a minute per workspace), map its fields with optional labels, see the rows and `custom.` keys they make, and connect. `BACKCAST_EGRESS_ALLOW` opens addresses on your own network to it as to CSV links.

  Upgrade: none.

- 01965bf: The Social posts page lists LinkedIn company pages (ADR 0052). Their posts link to LinkedIn, show LinkedIn's formats (document, poll, repost), can be put in a category by hand like any other post, and the activity timeline can draw impressions. When the grant lacks `r_organization_social`, the page names it and asks for a fresh LinkedIn sign-in instead of a Meta one.

  Upgrade: none.

- d5f195d: Connect organic TikTok and Pinterest, in beta (ADR 0050).

  - **TikTok**: the brand's account holder signs in through the workspace's TikTok app, once its TikTok Accounts permission is on and its account holder redirect URL (`/api/connect/callback/tiktok-account/`, ending in a slash) is allowed; or paste the app's ID and secret with a refresh token. The login lists the one account it was granted for. The TikTok row on Integrations shows the second redirect URL, and says TikTok needs the TikTok Accounts permission until a TikTok login works.
  - **Pinterest**: sign in through the same Pinterest app and permissions as Pinterest Ads, or paste a refresh token. The login offers its own business profile and the owner of each ad account it can read, once each.

  Upgrade: none. A self-hosted Backcast must be reachable at an https address without a port for TikTok's account holder sign-in.

- 4f3f0ef: Connect Okendo and Judge.me, both in beta (ADR 0047): Okendo with the store's Okendo User ID and Merchant API key, Judge.me with the shop's domain and private API token, each pasted once and sealed like every credential. Each connection takes the brand's reporting time zone, so reviews count on the brand's days. The worker syncs both; Integrations gains an Okendo and a Judge.me row for their saved logins, and the docs' connector table lists them.

  Upgrade: none.

- 0e8b646: New SEO metrics from Semrush (ADR 0022, as ADR 0036 changes it), each asked for as Semrush's own (`@semrush`). A domain's monthly figures: **Organic keywords**, **Estimated organic traffic**, **Organic traffic value**, **Backlinks**, **Referring domains** and **Authority Score**, levels as of a calendar month that answer only for one whole month of one domain in one market, never summed across months, domains or markets (`not_by_period` otherwise), and no data, never 0, for a month without a figure. Rank tracking: **Keywords tracked** and **Keywords ranked** beside the existing **Keywords in top 3** and **Keywords in top 10**, each campaign's latest checked day in the period, **Average rank** and **Visibility** as means over the keyword-days that report them, and **Estimated traffic from tracked keywords**. **Organic keywords in top 3** and **in top 10** join the catalog with no source yet. New breakdowns: `seo.domain` (the brand's own domain, or each competitor saved on the brand, which only this breakdown reads), `seo.market` and `rank.keyword`. The metric reference gains an SEO page.

  Upgrade: none.

- ce96a1d: Semrush can be connected, in beta (ADR 0022): paste your own Semrush API key (a Business plan with API units), pick a project's domain or type one, and the worker syncs its monthly figures, backlinks and Position Tracking rankings. The account picker says what reading costs in API units before anything is saved. Each Semrush connection has **SEO settings** for its market (the Semrush database) and the brand's competitors, up to 10 domains saved on the brand and read by every SEO connection of it, with an estimate of the units it spends a week and once for history. A key without API access or units is refused when connecting, saying which; a domain with no Position Tracking campaign says so on the connection while its other figures keep syncing. The demo brand gains Semrush data, with two competitors.

  Upgrade: none.

### Patch Changes

- bc7d6cf: A link to a card or section now lands with its title below the phone's sticky header, rather than
  under it: the targets on an engagement, the lead events from Google Analytics, the conversion
  sections and the field sections. On desktop, where there's no header bar, nothing changes.
- 7f71e18: The assistant's note drafts keep their card when a conversation reloads, the panel says "Drafting a
  note" while it drafts one, and the MCP guide lists `draft_note`.
- 1a77f76: Organic TikTok and Pinterest land in the organic social tables and the metric catalog (ADR 0050), each by its own source key, `@tiktok` and `@pinterest`, never added to TikTok Ads' or Pinterest Ads'. The worker syncs both.

  - New metric **Social outbound clicks** (`social_outbound_clicks`): clicks off the platform to a link the account set, a Pin's destination or a TikTok bio link.
  - TikTok answers social video views (labeled "organic and paid", as TikTok counts them), likes, comments, shares, engagements, outbound clicks (bio link clicks), reach, new followers, followers lost, net followers, followers and posts published.
  - Pinterest answers social impressions, social clicks (Pin clicks), outbound clicks, saves, its own engagements and followers. It has no social engagements or engagement rate rather than an undercount: build Pinterest's own rate as a custom metric of its engagements over its impressions.

  Upgrade: none.

- bcb7bac: A breakdown of reviews by product now says it leaves Judge.me's store reviews out (ADR 0047), with
  a `not_by_dimension` warning whose new `left_out` field names them (`review.subject` `store`).
  Charts show it as a notice. A `review.subject` filter that keeps store reviews out already, or an
  app with no store reviews in range, gets no warning.
- 168a968: Product review metrics from Okendo and Judge.me (ADR 0047, binding ADR 0022's review metrics): **New reviews**, **New review rating**, **Reviews** (every review to date), **Review rating** (the rating of all of them) and **New verified reviews**, each asked for as one app's own (`new_reviews@okendo`, `new_reviews@judge-me`) and never added together. Ratings are ratios of summed stars over summed reviews, never averages of averages. The catalog gains the `cumulative` aggregation for running totals: a period's value counts every day up to its last, so totals never add up across periods, and there's no data before the first review. New breakdowns `review.rating` (1 to 5 stars), `review.subject` (product or store) and `review.product`, usable in fields like every dimension. Metric reference docs gain a Reviews page.

  Upgrade: none.

- Updated dependencies [78ed410]
- Updated dependencies [00f5887]
- Updated dependencies [bf17c0d]
- Updated dependencies [5f697dc]
- Updated dependencies [de98539]
- Updated dependencies [9c0909d]
- Updated dependencies [9b183a0]
- Updated dependencies [b1e32bd]
- Updated dependencies [ca3ea18]
- Updated dependencies [01965bf]
- Updated dependencies [da2d949]
- Updated dependencies [1a77f76]
- Updated dependencies [5afe453]
- Updated dependencies [bcb7bac]
- Updated dependencies [c2efebf]
- Updated dependencies [757c244]
- Updated dependencies [168a968]
- Updated dependencies [b65fb81]
- Updated dependencies [1537002]
- Updated dependencies [94696da]
- Updated dependencies [0e8b646]
- Updated dependencies [2134693]
- Updated dependencies [ce96a1d]
- Updated dependencies [24d6604]
- Updated dependencies [8ee1e7e]
- Updated dependencies [34d1d3c]
- Updated dependencies [4b5b332]
  - @backcast/connector-callrail@0.20.0
  - @backcast/semantic@0.20.0
  - @backcast/core@0.20.0
  - @backcast/db@0.20.0
  - @backcast/warehouse@0.20.0
  - @backcast/ai@0.20.0
  - @backcast/connector-http@0.20.0
  - @backcast/connector-linkedin-pages@0.20.0
  - @backcast/connector-tiktok@0.20.0
  - @backcast/connector-pinterest@0.20.0
  - @backcast/connector-tiktok-ads@0.20.0
  - @backcast/connector-pinterest-ads@0.20.0
  - @backcast/connectors-sdk@0.20.0
  - @backcast/connector-okendo@0.20.0
  - @backcast/connector-judge-me@0.20.0
  - @backcast/connector-semrush@0.20.0
  - @backcast/demo@0.20.0
  - @backcast/connector-criteo@0.20.0
  - @backcast/connector-google-ads@0.20.0
  - @backcast/connector-microsoft-ads@0.20.0
  - @backcast/connector-linkedin-ads@0.20.0
  - @backcast/connector-snapchat-ads@0.20.0
  - @backcast/connector-reddit-ads@0.20.0
  - @backcast/connector-amazon-ads@0.20.0
  - @backcast/auth@0.20.0
  - @backcast/reporting@0.20.0
  - @backcast/goals@0.20.0
  - @backcast/plugin-api@0.20.0
  - @backcast/connector-facebook-pages@0.20.0
  - @backcast/connector-ga4@0.20.0
  - @backcast/connector-gsc@0.20.0
  - @backcast/connector-hubspot@0.20.0
  - @backcast/connector-instagram@0.20.0
  - @backcast/connector-klaviyo@0.20.0
  - @backcast/connector-merchant-center@0.20.0
  - @backcast/connector-youtube@0.20.0
  - @backcast/connector-adroll@0.20.0
  - @backcast/connector-choozle@0.20.0
  - @backcast/connector-csv@0.20.0
  - @backcast/connector-meta-ads@0.20.0
  - @backcast/connector-mntn@0.20.0
  - @backcast/connector-recharge@0.20.0
  - @backcast/connector-sheets@0.20.0
  - @backcast/connector-shopify@0.20.0
  - @backcast/plugins@0.20.0
  - @backcast/branding@0.20.0
  - @backcast/ui@0.20.0

## 0.19.0

### Minor Changes

- d757ca2: Connectors not yet checked against a real account are labeled Beta: on Integrations, in Add a connection, on their connect page and in the docs' connector table. Each loses the label once it's been synced from a real account and its totals compared with the platform's.
- 071f0ff: New Facebook Pages and Instagram connectors, in beta (ADR 0046), signed in through the same Meta app
  as Meta Ads: a Page's organic views, video views, reactions, Meta's post engagements, follows,
  unfollows, follower count and reach by day, and an Instagram professional account's views, likes,
  comments, shares, saves, total interactions, follows, unfollows, follower count and reach. Choosing
  a Page after signing in offers its linked Instagram account in the same step; each stays its own
  connection and source. New metrics **Social views**, **Social saves**, **Platform's own
  engagements**, **Social engagement rate (views)** and **Social reach**, which is stored at the
  platform's own periods (a day, 7 or 28 days, a week or a month) and never added up. **Social
  engagements** now counts saves where a platform reports them, and only rows reporting likes,
  comments and shares. Every Meta sign-in asks for the Page and
  Instagram permissions beside ads_read; an existing Meta Ads login keeps working.

  Upgrade: none.

- 6975a3d: Integrations signs in to Google once for every Google product switched on, in place of a button per product. Each product Google grants gets a workspace login to map to brands, and any left unticked on Google's screen are named.
- a00eb29: New LinkedIn Pages connector, in beta (ADR 0022): a company page's organic impressions, clicks, reactions, comments, shares, net and paid follower gains and follower count by day, with the posts it published, from LinkedIn's Community Management API. It signs in through a LinkedIn app of its own, since LinkedIn allows that product only alone on an app; LinkedIn Ads' app and logins keep working. Until a LinkedIn Pages login works, the connection form and the LinkedIn row on Integrations say the app needs the Community Management API, and a sign-in through an app without it says so. A scope removed later stops only the streams that need it and asks for a fresh sign-in. **Social impressions**, **Social clicks**, **Paid followers gained** and **Social engagement rate** now answer for LinkedIn Pages, and **Social comments**, **Social shares** and **Social engagements** gain it as a source.

  Upgrade: none.

- 85a4e65: New MNTN connector, in beta: streaming TV (CTV) spend, impressions, First Touch conversions and their value, view-through conversions and video plays to 25%, 50%, 75% and 100%, per campaign and day, from an advertiser's pasted Reporting API key. Clicks are read only when MNTN offers them to the advertiser and are otherwise unknown, never 0; clicks and the click rates aren't offered for MNTN until a real account shows what its clicks count (ADR 0051).

  Upgrade: none.

- 1b85b5b: A plugin can refuse a session that can make changes just before it starts, with the new `allowOperateAsWrite` host service (cloud request CR-23). The core asks it after recording the session, so a plugin that ends running sessions when an owner turns changes off can't miss one.
- 44c3fd2: Plugins can send email through the install's own email setup with `core.mail.send` (cloud request CR-22): to a workspace's owners, its members or one member, in the core's layout, within hourly limits per kind, with every send recorded and listed by `core.mail.sent`.
- c5d13dc: Organic post performance (ADR 0052). A new warehouse table, `wh.social_post_snapshot` (migration
  0107), holds each post's lifetime counters as read on a day, with its age then, so posts can be
  compared at the same age. Facebook Pages and Instagram read each post's counters every day for its
  first 30 days, then on days 60 and 90 (a new connection reads every post of the last two years once,
  at its real age); YouTube's come from its per-video days as running totals. A grant that can't read
  post insights skips them, and the account's totals keep syncing.

  New metrics measure posts at the same age: **Post views**, **Post reach**, **Post engagements**,
  **Post engagement rate**, **Posts measured** and views, reach and engagements **per post**, each at
  1, 7 and 30 days, by the day a post was published; and **Posts published**. They split by new post
  dimensions (`post.id`, `post.caption`, `post.format`, `post.published_date`, `post.weekday`,
  `post.hour`, the last three in the brand's time zone), which a custom field's rules can read.

  Post categories are fields over posts. A category set by hand on one post is kept in a lookup of
  the field's on `post.id`, which the field reads before its rules, so it always wins and is in the
  lookup's change log. The assistant can suggest categories from posts' captions as a lookup draft
  that does nothing until someone accepts it, and describes patterns between posts without saying a
  post caused a change in the account's numbers.

  A new **Social posts** page for each brand shows one organic account at a time: an account metric by
  day with a dot on each day a post went out (and, on its own axis, Google Analytics sessions from
  organic social or Shopify orders), the top posts at 1, 7 or 30 days, and each category of a field
  over posts against the period before. A category can be set on a post by hand there. When a grant
  can't read post insights, the page says which permission to grant.

  Upgrade: none.

- dd29922: New Recharge connector, in beta (ADR 0048): a subscription store's subscriptions, the charges that took money and a daily count of active subscriptions, from a pasted API token with read access only. Recharge is its own source and never adds into Shopify's revenue or orders. No customer data is read: no ids, names, emails, addresses or the customer's own cancellation comments.

  New metrics, each asked for as Recharge's own (`@recharge`): new, canceled and active subscriptions, subscription charges, subscription revenue (after discounts and refunds, before tax and shipping), subscription refunds and the subscription churn rate. Active subscriptions and churn start the day the store is connected, from the daily count: Recharge keeps no history of them. Churn divides a period's cancellations by the active count the day before it starts, and is empty with a `no_snapshot` warning when there's none. New breakdowns: `subscription.product`, `subscription.variant`, `subscription.interval`, `subscription.is_prepaid`, `subscription.cancellation_reason` and `subscription.charge_type`.

  A Recharge token can be made to expire. Its date is kept with the login, and the connection shows it, with a warning in the last week, so a new token can be pasted in time; an expired one asks for a new login.

  A custom metric that adds Recharge's subscription revenue to Shopify's revenue or gross sales counts the same orders' money twice: it now carries a `same_orders_overlap` warning, in the builder as it's built and wherever it's read, and can still be saved. Fields offers a **Revenue per charge (Recharge)** template.

  The warehouse gains `wh.subscriptions` and `wh.subscription_charges` as records, the products they name in `wh.subscription_products`, and `wh.subscription_snapshot` for the daily count. Subscriptions are kept whole under retention, as CRM deals are.

  Upgrade: none.

- 144cb22: Timeline flags (ADR 0053), part one: a brand's notes. A new table, `brand_notes` (migration 0108),
  holds text pinned to a day or a run of days, for the whole brand or one connection or campaign,
  with a change log of every edit and delete. Notes are internal unless marked shared.

  The query API answers timeline flags beside a time series: send `flags: true` (or the kinds you
  want) and the answer carries `flags`, by day: the brand's notes, posts published and efforts'
  starts and ends, from the sources the metrics read and never another source's. A key that sees
  shared targets only gets shared notes only. MCP's `query_metrics` and the assistant read them; the
  assistant may cite a note as context, and never says a flag caused a change.

  Creative launches come from each ad's days with impressions: an ad's first day is a "creative
  launched" flag, several in one ad set on one day one "creative refresh" flag listing them, and its
  last day, once 7 days with none follow, a "creative stopped" flag. A new metric, **Ads launched**,
  counts ads by their first day with impressions, by platform, campaign, ad set or ad.

  Campaign changes land in a new warehouse table, `wh.ad_change_events` (migration 0109), and become
  flags on charts of their platform: Google Ads reads the account's change history (the last 30
  days) and Meta Ads the ad account's activity log, each change with what changed and its old and
  new values where the platform gives them, never who made it. TikTok Ads, which has no change
  history the connector can read, stores each campaign's and ad group's status, daily budget and bid
  type every day in `wh.ad_settings_snapshot`, and a change from one day to the next is flagged "on
  or before" the day it was seen. Meta does the same while its login can't read the activity log,
  and the query API says so with a `change_log_unavailable` warning.

  Every chart over time now shows a row of flags under its axis: a dot on each day with flags, one
  marker with a count for several, which lists them when tapped. **Flags shown** picks the kinds, and
  notes and campaign changes show by default everywhere, creative launches and posts on charts of ad
  metrics and on Social posts. A new **Notes** page lists a brand's notes, and a note can be added
  from any chart. The assistant and MCP clients can draft a note, which is saved only when someone
  adds it. "Include internal targets" on a report is now "Include internal targets and notes".

  Two new field templates sort the paid side by ad set and ad: **Creative type** (UGC, video, static)
  and **Ad set funnel stage** (prospecting, retargeting), from their names and the ad's format. The
  assistant can suggest ad sets' categories as a lookup draft on the ad set, saved only when someone
  accepts it.

  Upgrade: none.

### Patch Changes

- d765c0d: The Fields page has a tab per section (Fields, Lookups, Custom metrics, From your sources), each a link of its own (`?tab=`), loading only what it shows; an assistant draft opens on its own tab. The brand's Conversions page now holds what the brand counts: its online sales and leads halves (added and removed there, with the Dashboard reset choice after a change), the purchase and Google Ads lead actions under each, and the Google Analytics lead events, which show even with no ad accounts. Settings keep the brand's name, theme and logo.
- Updated dependencies [67fd1f8]
- Updated dependencies [071f0ff]
- Updated dependencies [a00eb29]
- Updated dependencies [85a4e65]
- Updated dependencies [1b85b5b]
- Updated dependencies [44c3fd2]
- Updated dependencies [c5d13dc]
- Updated dependencies [dd29922]
- Updated dependencies [144cb22]
  - @backcast/db@0.19.0
  - @backcast/semantic@0.19.0
  - @backcast/core@0.19.0
  - @backcast/connector-meta-ads@0.19.0
  - @backcast/connector-facebook-pages@0.19.0
  - @backcast/connector-instagram@0.19.0
  - @backcast/connector-linkedin-pages@0.19.0
  - @backcast/connector-linkedin-ads@0.19.0
  - @backcast/connector-mntn@0.19.0
  - @backcast/goals@0.19.0
  - @backcast/plugin-api@0.19.0
  - @backcast/ai@0.19.0
  - @backcast/ui@0.19.0
  - @backcast/connector-recharge@0.19.0
  - @backcast/connector-google-ads@0.19.0
  - @backcast/connector-tiktok-ads@0.19.0
  - @backcast/reporting@0.19.0
  - @backcast/auth@0.19.0
  - @backcast/demo@0.19.0
  - @backcast/connector-ga4@0.19.0
  - @backcast/connector-gsc@0.19.0
  - @backcast/connector-hubspot@0.19.0
  - @backcast/connector-klaviyo@0.19.0
  - @backcast/connector-merchant-center@0.19.0
  - @backcast/connector-youtube@0.19.0
  - @backcast/plugins@0.19.0
  - @backcast/branding@0.19.0
  - @backcast/connectors-sdk@0.19.0
  - @backcast/connector-adroll@0.19.0
  - @backcast/connector-amazon-ads@0.19.0
  - @backcast/connector-choozle@0.19.0
  - @backcast/connector-criteo@0.19.0
  - @backcast/connector-csv@0.19.0
  - @backcast/connector-microsoft-ads@0.19.0
  - @backcast/connector-pinterest-ads@0.19.0
  - @backcast/connector-reddit-ads@0.19.0
  - @backcast/connector-sheets@0.19.0
  - @backcast/connector-shopify@0.19.0
  - @backcast/connector-snapchat-ads@0.19.0

## 0.18.0

### Minor Changes

- 60c7108: Add the AdRoll connector: daily campaign spend, impressions, clicks and conversions per
  advertisable, from AdRoll's GraphQL reporting API, in UTC days and the advertisable's own currency.
  Workspaces can add AdRoll apps under Integrations and connect advertisables by signing in with
  AdRoll (from a brand, or once for the workspace with its advertisables mapped to brands) or pasting
  a refresh token. AdRoll's single-use refresh tokens are replaced on every renewal and saved before
  use. Click-through and view-through conversions stay two separate actions, never added together;
  click-through conversions are AdRoll's purchases. Every metric reads AdRoll as its own source
  (`spend@adroll`, `ad_conversions@adroll`), and the Channel field template counts it as
  programmatic.
- 4879815: Add the Amazon Ads connector: Sponsored Products spend, impressions, clicks and 7-day attributed
  purchases and sales per advertiser profile, by campaign, ad group, keyword and search term. Connect
  a profile by pasting a Login with Amazon client and refresh token in a brand, or paste the login
  once on Integrations and map its profiles to brands. Every metric reads Amazon as its own source
  (`spend@amazon-ads`, `ad_conversions@amazon-ads`); it's never added to another platform's numbers,
  and the Channel field template gives it a value of its own, Retail media.
- bef4869: Sign in with Amazon to connect Amazon Ads: migration 0098 adds the `amazon` platform app kind, so a workspace adds its Login with Amazon client under Integrations once and people sign in through it, picking the region (North America, Europe or Far East) the advertising accounts are in. A pasted refresh token still works.

  Upgrade: none. The migration runs on start.

- 0bf0c5e: The assistant can draft custom metrics for owners and admins (ADR 0037), from a metric template or its own steps. A draft changes nothing: it shows as a card under the answer, and the person opens it on the Fields page, changes anything in the builder, and accepts or discards it. It's checked as the builder checks a save, and the numbers in its name and summary are checked like an answer's. New read tool `list_metric_templates`.
- 38abddd: Add the Criteo connector: daily campaign and ad set spend, displays, clicks and sales per
  advertiser, from Criteo's Marketing Solutions statistics, in the brand's reporting time zone and
  currency. Workspaces can add Criteo apps under Integrations and connect advertisers by signing in
  with Criteo (from a brand, or once for the workspace with its advertisers mapped to brands) or
  pasting a refresh token. Sales after a click and after a display stay two separate actions, never
  added together; post-click sales are Criteo's purchases. Every metric reads Criteo as its own source
  (`spend@criteo`, `ad_conversions@criteo`), and the Channel field template counts it as
  programmatic.
- f324170: A held weekly check of a stream's records (ADR 0041) now shows on the Health page, in its connection's row, and an owner or admin can accept its deletions there within a week. Accepting records who and when and queues the connection's sync, which runs the check once at its start on the ids it listed, sparing any record changed since. The daily sweep deletes listings a stopped worker left behind and the listed ids of held checks over a week old.

  The check's reason is now plain words: "The weekly check of deals found 24 of 120 deals no longer on HubSpot (20%), over the 10% limit, so nothing was removed." The Health page names a HubSpot connection's platform HubSpot, not hubspot.

  Upgrade: none.

- 62347bf: Lookups can be drafted (ADR 0037). A second kind of AI draft, `lookup`, holds a new lookup with its entries, or names for one of the brand's lookups' values with no name yet. The Fields page opens one in the lookup card's draft mode: a new lookup as a card of its own, names on the lookup they're for, marked. Change anything, then **Accept** runs New lookup's or Save lookup's own save with every check again; **Discard draft** drops it. A drafted name with a number the check couldn't trace keeps Accept off until it's changed or ticked as checked. The assistant and MCP tools that make these drafts follow in the next change.

  Upgrade: none.

- 78d80a9: The assistant and MCP keys that can draft can draft lookups (ADR 0037). `draft_lookup` proposes names for a lookup's values with no name yet, or a new lookup with its entries, for an owner or admin to open on the Fields page and accept or discard. It's checked by the lookup card's own save in a savepoint that's rolled back, it only adds names, and the names it chose are checked for numbers. The chat's card reads **AI draft · lookup** and opens the lookup's card; MCP answers with the same address. The prompt's version is `2026-12-16.2`.

  Upgrade: none. MCP keys made with **Can draft** get the tool at once.

- a810776: Reports mark a value a lookup has no name for with "no name yet", in breakdowns and tables, linking an owner or admin to the Fields page's lookups. A report's filter by a lookup lists its names first, then the values with no name yet.
- aec9c9b: MCP clients can draft custom metrics (ADR 0037). Turning MCP on offers **Can draft**: a key made with it adds `draft_custom_metric`, which drafts for the owner or admin who made the key, answers with the draft's address on the Fields page, and flags every number in its text. Nothing changes until that person accepts the draft. Every key also gets `list_metric_templates`. Migration 0095 adds `api_keys.can_draft`, off for every key.

  Upgrade: none. Existing MCP keys can't draft; to let an assistant draft, turn MCP off and on again with **Can draft** ticked.

- d5410a8: Add the Microsoft Advertising connector: daily campaign spend, impressions, clicks, conversions and
  revenue, conversions per goal, and the same by ad group, keyword and search term, in each account's
  own time zone and currency. Workspaces can add Microsoft apps, with their developer token, under
  Integrations, and connect accounts by signing in with Microsoft (from a brand, or once for the
  workspace with its accounts mapped to brands) or pasting a refresh token. Every metric reads it as
  its own source (`spend@microsoft-ads`); it's never added to another platform's numbers, and the
  Channel field template puts its campaigns beside Google's.
- 86636bc: Add the Pinterest Ads connector: daily campaign, ad group and ad spend, impressions, clicks, saves
  and conversions per ad account, from Pinterest's asynchronous reports, in the account's own time
  zone and currency. Workspaces can add Pinterest apps under Integrations and connect ad accounts
  by signing in with Pinterest (from a brand, or once for the workspace with its accounts mapped to
  brands) or pasting a refresh token. Every Pinterest campaign becomes an effort after its sync. Every
  metric reads Pinterest as its own source (`spend@pinterest-ads`, `ad_conversions@pinterest-ads`);
  it's never added to another platform's numbers, and the Channel field template counts it as paid
  social.
- 4065e53: Each platform's logo now shows next to its name in the platform picker, on the Connections page, on Health and in the Integrations rows. A platform with no logo to show keeps its short label.
- 20352cf: Integrations lists StackAdapt and The Trade Desk as **No API yet**: each opens its reporting API
  only to accounts its account team grants it to, with its docs behind a login, so there's no public
  reference to build a connector against. Each row says why and links to its issue (#352, #351).

  Upgrade: none.

- a81f95d: Add the Reddit Ads connector: daily campaign, ad group and ad spend, impressions, clicks and
  conversions per ad account, from Reddit's Ads API, in the account's own time zone and currency.
  Workspaces can add Reddit apps under Integrations and connect ad accounts by signing in with Reddit
  (from a brand, or once for the workspace with its accounts mapped to brands) or pasting a refresh
  token. Every Reddit campaign becomes an effort after its sync. Every metric reads Reddit as its own
  source (`spend@reddit-ads`, `ad_conversions@reddit-ads`); it's never added to another platform's
  numbers, and the Channel field template counts it as paid social.
- d891c94: Removing a login on **Integrations** links the platform's own page for removing app access where it has one: Google's third-party apps and services, Meta's business integrations, Shopify's apps, LinkedIn's permitted services and HubSpot's connected apps.
- c1c3b8d: Integrations lists Attentive and Postscript as **No API yet**: neither's public API returns a campaign's or flow's sends, clicks, orders or revenue, so neither can be connected. Each row says why and links to its issue (#330, #331).

  Upgrade: none.

- 036e1da: Add the Snapchat Ads connector: daily campaign, ad squad and ad spend, impressions, swipe ups,
  video views and conversions per ad account, from Snap's Marketing API, in the account's own time
  zone and currency. Workspaces can add Snapchat apps under Integrations and connect ad accounts by
  signing in with Snapchat (from a brand, or once for the workspace with its accounts mapped to
  brands) or pasting a refresh token. Every Snapchat campaign becomes an effort after its sync. Every
  metric reads Snapchat as its own source (`spend@snapchat-ads`, `ad_conversions@snapchat-ads`); it's
  never added to another platform's numbers, and the Channel field template counts it as paid social.
- 76e92f4: AI drafts of targets (ADR 0037): a third draft kind, `target`, opens on its engagement's page, filled into the target form beside what the metric did over its last complete month or quarter. Accept saves it as Add target does; a draft drafted as shared still needs the form's confirmation ticked. The tools that make target drafts come in a later change.
- afe3d8d: The assistant and MCP keys that can draft can draft targets (ADR 0037). `draft_target` proposes a target on one of the brand's engagements, for an owner or admin to open on the engagement's page and accept or discard. It's checked by Add target's own save in a savepoint that's rolled back, it's internal unless it asks for shared (and a shared one still waits for the person to confirm), and its summary is checked for numbers. The chat's card reads **AI draft · target** and opens the engagement's targets; MCP answers with the same address. The prompt's version is `2026-12-16.3`.

  Upgrade: none. MCP keys made with **Can draft** get the tool at once.

### Patch Changes

- 770780e: HubSpot marketing emails (ADR 0026). The HubSpot connector gains a `marketing_emails` stream: each email that has sent, on the day it was published, with its sent, delivered, bounced, open, click and unsubscribe counts, re-read for 60 days. They land in the email tables as HubSpot's own source (`delivered@hubspot`, `open_rate@hubspot` and so on), never added into Klaviyo's, and each email becomes an effort. HubSpot attributes no orders to an email, so migration 0101 lets an email's conversions be unknown (all three columns null together), and email conversions stay Klaviyo's alone. A portal without Marketing Hub, or a key without the `content` scope, reads no emails and stays healthy.

  Upgrade: none. The migration runs on start. Add the `content` scope to a HubSpot key to load its portal's marketing emails.

- Updated dependencies [60c7108]
- Updated dependencies [3e0ffbc]
- Updated dependencies [4879815]
- Updated dependencies [bef4869]
- Updated dependencies [0bf0c5e]
- Updated dependencies [38abddd]
- Updated dependencies [770780e]
- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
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
  - @backcast/connector-adroll@0.18.0
  - @backcast/db@0.18.0
  - @backcast/goals@0.18.0
  - @backcast/semantic@0.18.0
  - @backcast/core@0.18.0
  - @backcast/connector-amazon-ads@0.18.0
  - @backcast/ai@0.18.0
  - @backcast/connector-criteo@0.18.0
  - @backcast/connector-hubspot@0.18.0
  - @backcast/connectors-sdk@0.18.0
  - @backcast/connector-microsoft-ads@0.18.0
  - @backcast/connector-pinterest-ads@0.18.0
  - @backcast/connector-reddit-ads@0.18.0
  - @backcast/connector-snapchat-ads@0.18.0
  - @backcast/connector-ga4@0.18.0
  - @backcast/connector-gsc@0.18.0
  - @backcast/connector-klaviyo@0.18.0
  - @backcast/connector-merchant-center@0.18.0
  - @backcast/connector-youtube@0.18.0
  - @backcast/demo@0.18.0
  - @backcast/auth@0.18.0
  - @backcast/plugin-api@0.18.0
  - @backcast/reporting@0.18.0
  - @backcast/connector-choozle@0.18.0
  - @backcast/connector-csv@0.18.0
  - @backcast/connector-google-ads@0.18.0
  - @backcast/connector-linkedin-ads@0.18.0
  - @backcast/connector-meta-ads@0.18.0
  - @backcast/connector-sheets@0.18.0
  - @backcast/connector-shopify@0.18.0
  - @backcast/connector-tiktok-ads@0.18.0
  - @backcast/plugins@0.18.0
  - @backcast/branding@0.18.0
  - @backcast/ui@0.18.0

## 0.17.0

### Minor Changes

- a498410: Blends become custom metrics (ADR 0045). Migration 0093 copies each blend into a custom metric of the same key and name, across its sources (`metric.<key>`): a sum adds its parts, a ratio divides its sums times its multiplier, a calculated blend keeps its steps. Saved reports, report versions and templates, targets and custom metrics that read `blend.<key>` are rewritten to `metric.<key>`, and the blend tables go. The Blends section of the Fields page, the blend mark, a blend's parts under its number and beside it in CSV files, `blend.` keys, `meta.blends`, the rows' `parts`, MCP's `blends` and a target's `blend`, and the assistant's "blend not named" check are gone. A target on efforts across platforms still shows each platform's part, with no blend mark. Removed exports: the blend schemas of `@backcast/core` (`Blend`, `BlendDefinition`, `isBlendKey`, `QueryBlend`, `ToolBlend` and the rest), the blend helpers of `@backcast/db`, and `checkBlend`, `checkBlendDefinition` and `queryBlendedMetrics` of `@backcast/semantic`.

  Upgrade: blends are custom metrics now, asked for as `metric.<key>` instead of `blend.<key>`. Saved reports, targets and templates are rewritten for you; change saved API calls, MCP prompts and dashboards outside Backcast that ask for `blend.` keys or read `meta.blends` or `parts`. A blend's change log becomes one entry, as it stands. Back up before you upgrade: the down migration brings the blend tables back empty.

- b2947a5: A custom metric may read any sources your team picks (ADR 0045). The builder saves a custom metric whatever it reads: one of one source is still asked for as `metric.<key>@<source>`, and one of several as `metric.<key>`, with no source. There's no "it will be a blend" notice or **Save blend** button any more. In the query API, `meta.metrics` gives each custom metric's `source` (null across sources) and `sources`, every source it reads; one that adds more than one ad platform's own conversions carries `attribution_overlap`. Targets can be set on one. The demo's **Paid cost per order** is now a custom metric.
- 484b533: Field templates on the Fields page. **Field templates**, beside **New field**, lists starting rules for Channel, Funnel stage and Campaign type. **Use** opens the field editor with the rules filled in and the preview showing what they make of your campaigns; change them to fit your campaign names and save it as your own field. Backcast never adds one on its own. A dialog opened from inside another no longer closes the one beneath it when it closes.
- 71dba73: Connect once on **Integrations** and map to brands. Each row lists the workspace's logins for its connectors, with how many connections each serves and whether it needs reconnecting. Choozle and HubSpot have **Add a <name> login**: paste the key once for the whole workspace, then **Map accounts** lists every account it reaches with a brand to choose for each. Nothing is connected until you choose, and you can come back after adding a brand. New `providerConnections` query.
- 4bb9b53: Remove a login from **Integrations**. A login's page ends with **Remove login…**, which lists the connections it's the only login of before you confirm. Those connections stay, with their data, and pause until another login is linked. Nothing is revoked at the platform. New `removeLogin` query.
- 93174d9: Settings' **Apps** tab is now **Integrations**, at `/settings/integrations`. Links to the old `/settings/apps` address, including a `#<platform>` that opens a row, still land there.
- 271bfa9: Sign in from **Integrations**. Where a platform has an app set up (or Google, with the server's own client), its row offers **Add a <connector> login**, which signs in with no brand and goes on to map the accounts the login reaches to brands. Connect Google (several products at once) and Google Sheets stay a brand's.
- 0bae06c: Every row on **Integrations** says what its platform takes and where it stands, instead of "Not needed". Choozle and HubSpot show the workspace's logins for them ("No login yet", "2 logins", "1 needs reconnecting"), and CSV file says it's added by a file link per brand. `listLogins` lists every provider's logins when no provider is named.
- 062ffc5: Metric templates on the Fields page. **Templates**, beside **New metric**, lists common metrics (ROAS, MER, CAC, CPA, CPC, CPM, CTR, cost per lead and total ad spend; AOV, new customer revenue share, returning customer rate, revenue per session and conversion rate; Klaviyo's revenue per recipient, click rate and placed order rate), one variant per source and named by it, such as **ROAS (Shopify sales)** and **ROAS (GA4 sales)**. Pick one, tick the ad platforms it adds up, and save it as your own custom metric, stored as its formula and yours to rename, edit or archive. Backcast never adds or suggests one on its own; one whose sources the brand lacks says what to connect.
- 31cad81: Lookups, custom metrics and the fields a team picks from its sources are always on: `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` are gone, with `lookupTablesEnabled`, `customMetricsEnabled` and `sourceFieldsEnabled` in `@backcast/core` (ADR 0043, 0044). An install that set one to `off` now shows, answers and syncs what it had turned off; what was saved while it was off is kept and comes back as it was.

  Upgrade: the switches no longer exist. Self-hosters: remove `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` from your environment if you set them; they're ignored, and nothing turns these features off.

- f5aee50: No move to sources and no blend offers (ADR 0045). Backcast no longer rewrites saved reports, templates, Dashboards and targets to sources (neither as the web app starts nor when a report is opened, restored or made from a template), and offers no ready-made blends: none at brand setup, on the Overview, on the Fields page or in place of a total. Migration 0092 drops the offers and the record of brands moved. A module that still names a metric without its source says "Pick a metric", naming it. A target's change log and Backcast's own history entries stay. Removed: `offerReadyMadeBlends`, `BLEND_TEMPLATES` and the other ready-made blend exports of `@backcast/semantic`, the offer helpers of `@backcast/db`, `pointTargetsAt` and `linkProviders` of `@backcast/goals`, and `migrateDefinition` and the rest of `@backcast/reporting`'s migrate module.

  Upgrade: nothing moves saved reports, targets or templates to sources any more. A module or target still on a metric without its source (`spend`) shows "Pick a metric" or isn't measured (`source_required`) until someone picks the metric on its source, or a custom metric your team builds over several sources. Open blend offers are dropped.

- a4eaa1d: Every source's own fields are on by default (ADR 0044, Stack A): the Fields page's From your sources, picked GA4 and Google Ads fields in reports, targets, the API and MCP, and their sync.
- 6955e12: Metrics by source for everyone (ADR 0042, step 9). Backcast never adds two sources together on its own: every metric reads one source, named in its key (`spend@meta-ads`, `revenue@shopify`), and the only numbers across sources are custom metrics your team builds or picks from a template on the Fields page (ADR 0045). `BACKCAST_SOURCED_METRICS` is gone.

  **For API key holders:** `/v1` isn't published yet (releases are 0.x), so this changes without a new version. A query with a metric key that names no source, such as `spend`, is now refused: `400 source_required`, with `sources` listing the keys the brand has for each one, such as `{ "spend": ["spend@google-ads", "spend@meta-ads"] }`. Ask for each metric on its source, or for a custom metric (`metric.<key>`). `revenue_scope` is ignored for this release and then removed: the source says whose revenue it is. MCP's `query_metrics` refuses the same way, and `list_metrics` without a `brand_id` says every key needs a source and a brand.

  Targets on efforts keep their bare keys, which mean the efforts' own campaigns across their platforms; they're never refused.

  Upgrade: bare metric keys are refused. Self-hosters: remove `BACKCAST_SOURCED_METRICS` from your environment (it's ignored). Saved reports and targets on a metric without its source show "Pick a metric" or aren't measured (`source_required`) until someone picks the metric on its source or a custom metric. API and MCP users: every key in `POST /v1/query` and `query_metrics` must name its source (`spend@meta-ads`) or be a custom metric (`metric.<key>`); a bare key is a `400` with the code `source_required` and, in `sources`, the keys to ask for instead. Call `list_metrics` with a `brand_id` for each brand's keys. Saved calls, scripts and dashboards outside Backcast that send bare keys must be changed before you upgrade.

### Patch Changes

- 575739c: Custom metrics are on for every install (ADR 0044, Stack B).
- 2b91c4f: A picked metric (ADR 0044) grouped by a dimension now answers no value, not 0, for a group or day with none of its rows: a table of a custom event's value by form showed "(not set)" as $0.00. Standard metrics keep their rule that a day the source reported is 0 where a group has none of its rows.
- Updated dependencies [a498410]
- Updated dependencies [b2947a5]
- Updated dependencies [575739c]
- Updated dependencies [484b533]
- Updated dependencies [71dba73]
- Updated dependencies [4bb9b53]
- Updated dependencies [0bae06c]
- Updated dependencies [062ffc5]
- Updated dependencies [31cad81]
- Updated dependencies [f5aee50]
- Updated dependencies [bcae581]
- Updated dependencies [2b91c4f]
- Updated dependencies [a4eaa1d]
- Updated dependencies [6955e12]
  - @backcast/core@0.17.0
  - @backcast/db@0.17.0
  - @backcast/semantic@0.17.0
  - @backcast/ai@0.17.0
  - @backcast/goals@0.17.0
  - @backcast/reporting@0.17.0
  - @backcast/demo@0.17.0
  - @backcast/ui@0.17.0
  - @backcast/auth@0.17.0
  - @backcast/plugin-api@0.17.0
  - @backcast/connector-ga4@0.17.0
  - @backcast/connector-gsc@0.17.0
  - @backcast/connector-hubspot@0.17.0
  - @backcast/connector-klaviyo@0.17.0
  - @backcast/connector-merchant-center@0.17.0
  - @backcast/connector-youtube@0.17.0
  - @backcast/plugins@0.17.0
  - @backcast/branding@0.17.0
  - @backcast/connectors-sdk@0.17.0
  - @backcast/connector-choozle@0.17.0
  - @backcast/connector-csv@0.17.0
  - @backcast/connector-google-ads@0.17.0
  - @backcast/connector-linkedin-ads@0.17.0
  - @backcast/connector-meta-ads@0.17.0
  - @backcast/connector-sheets@0.17.0
  - @backcast/connector-shopify@0.17.0
  - @backcast/connector-tiktok-ads@0.17.0

## 0.16.0

### Minor Changes

- 2ac4176: Adding a connection is easier to follow: each page says which of the three steps it is (also in its title, for screen readers) and has a Cancel button back to the brand's Connections. Where a platform offers sign-in, the paste form waits behind "Paste credentials instead" rather than sitting under the sign-in button; with no way to sign in it's shown straight away. On a phone, the account lists grow with the page instead of scrolling in a box of their own. Each platform's tile has a short label no other platform shares, such as "Ads", "GA4", "GSC" and "Sh" for the Google products.
- 6048eaa: The Fields page's metric builder (ADR 0044, Stack B step 4), behind `BACKCAST_CUSTOM_METRICS` with `BACKCAST_SOURCED_METRICS`: a **Custom metrics** section lists the brand's own metrics, each with its value over the last 30 days, its source, its steps in words and its change log. **New metric** filters a metric by conditions on each of its sources' dimensions, or calculates one metric with another or a number, then scales it. As it's built the server says what it saves as: a metric of its one source, or a blend the moment a second source is in it, which the builder says above **Save blend**. A calculated blend's **Edit** opens the same builder. The semantic layer gains `metricKeySources`, and `builtMetricKey` gives what a definition adds up.

  Upgrade: none

- 317831c: Custom metrics in reports, files, MCP and the assistant (ADR 0044, Stack B step 5), behind `BACKCAST_CUSTOM_METRICS` with `BACKCAST_SOURCED_METRICS`: a report module takes `metric.<key>@<source>` beside sourced keys and blends, the picker lists the brand's custom metrics under **Custom metrics**, and each is named, formatted and exported like a connector's metric ("Brand spend · Google Ads", "Brand spend (Google Ads)"). MCP's `list_metrics` gives them as `team_metrics`, `query_metrics` takes their keys, and the assistant states one as the team's metric with its source.

  Upgrade: none

- aea2c21: Targets on custom metrics (ADR 0044, Stack B step 5): migration 0089 lets a target name a custom metric (`metric.<key>@<source>`) or a picked field (`field.<id>@<source>`). With `BACKCAST_CUSTOM_METRICS` on, the target form lists the brand's custom metrics, a target on one is measured through the semantic layer and named with its source, and it's paced through the period only when the metric adds up over days.

  Upgrade: none

- 5b8b414: Targets on efforts are measured (ADR 0042, items 64 and 65). A target on an engagement that counts only its efforts, or on an effort, reads only the efforts' own campaigns, sends and flows: one platform as that source, several as the efforts' own blend, marked **Blend** with each platform's part beside the total. Picking **Only this engagement's efforts** in the target form lists only metrics the campaigns report and says why store-wide numbers, such as Shopify's net sales, aren't offered. MCP's `target_pacing` measures them too, with its shape unchanged.

  Upgrade: none

- e0dd873: The Fields page picks dimensions (ADR 0043, step 1, second part), behind `BACKCAST_LOOKUP_TABLES`. A rule's condition can read any dimension a source reports, such as a page, a landing page, a UTM source or an ad group, and its value can be a field as it is. While you write it, **Resolves to** lists the dimension's values over the last 30 days on each source that has it, by that source's own measure (page views for a page, sessions for a landing page, spend for an ad dimension, net sales for a store's), one table per source, never added together.
- db9771f: Fields read any dimension (ADR 0043, step 1), behind `BACKCAST_LOOKUP_TABLES`. A custom dimension's rules can read any dimension of any source, such as `web.page` or `order.utm_source`, together with campaign fields and other fields, and a rule can answer a field's whole value as it is. A field is evaluated per row: on a source that doesn't carry a dimension, a condition on it isn't met and the next rule is tried, so each source groups by what it carries, and one carrying none of the field's reads falls to its fallback. Each metric still reads its own source; nothing is added across sources. Distinct counts and stored-period measures don't split by a field, so no one is counted twice. Fields over campaigns answer as before while the flag is off.
- fcb2fa8: Id dimensions (ADR 0043, step 2), behind `BACKCAST_LOOKUP_TABLES`: `group_by` and `filter` take `campaign_id` (every ad platform's campaign id, beside `campaign_name`), Klaviyo's `email.campaign`, `email.campaign_id`, `email.flow` and `email.flow_id`, so email metrics split at all, and Shopify's `product.id`. Each reads a column the warehouse already holds. By `email.campaign` a flow's sends are "(not set)", and by `email.flow` a campaign's, so the groups add up to the whole. With the flag off, a query by one is refused.
- ef41507: More for lookups on the Fields page (ADR 0043, step 5), behind `BACKCAST_LOOKUP_TABLES`: undo a change from a lookup's log, copy a lookup to another source with its entries, save one as a workspace lookup every brand with its source reads, change it for one brand and reset it, and pick a lookup in a field's rules, with the preview evaluating it.
- 4e54342: Lookups on the Fields page (ADR 0043, step 5), behind `BACKCAST_LOOKUP_TABLES`: owners and admins make a lookup on one of the brand's sources and dimensions, then name its values in a table, by pasting two columns from a spreadsheet or importing a CSV file after a preview of what's added, renamed, unchanged and refused, merged into the list or replacing it. The list is saved whole, can be downloaded as a CSV file, and keeps a change log. Archive keeps a lookup answering reports; Delete is for one no field reads.
- 11a12c6: Lookups are on by default (ADR 0043): lookups on the Fields page, fields that read any dimension of any source, the id dimensions (`campaign_id`, `email.*`, `product.id`), lookups in reports and `meta.lookups` in the query API, with no setting to change. Set `BACKCAST_LOOKUP_TABLES=off` to turn them off; what's saved is kept. A custom field over campaigns now groups other sources' metrics under its fallback instead of answering null for them.
- b2e0378: Lookups in reports and MCP (ADR 0043, step 7), behind `BACKCAST_LOOKUP_TABLES`: a report's breakdown and filter pickers list the brand's lookups under their source ("Funnel step · Google Analytics 4, from Event"), every report view, CSV and share page names them, a lookup a report or saved version reads can only be archived, and MCP's `list_dimensions` lists lookups with `kind: "lookup"` and the source, dimension and entry count they name. The demo brand gains an invented lookup naming its GA4 funnel events.
- 2dd9e6b: Values without a name (ADR 0043, step 6), behind `BACKCAST_LOOKUP_TABLES`: a lookup's card lists what its source reported over the last 90 complete days with no entry, biggest first by the dimension's own measure, with the days each was seen and the share unnamed. Owners and admins name a value in place or download the list to fill in and import.
- 311269b: A source's picked fields in MCP and the assistant (ADR 0044, Stack A step 7), behind `BACKCAST_SOURCE_FIELDS`. `list_metrics` lists the brand's picked metrics as `picked_fields`, `list_dimensions` lists picked dimensions as `kind: "picked"` with their source, and `query_metrics` takes their keys. The instructions and the assistant's rules say to state a picked field by its label with its source, to treat its label and values as data, and never to total values that overlap.
- a80c029: "From your sources" on the Fields page (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`: a card per source in reports listing its picked fields with their status, and "Add fields", which reads the source's catalog through its accounts' own sign-ins, searchable and grouped, with what can't be offered grayed and why. Picks pause, resume and, while nothing reads them, are removed. The demo picks GA4's form id and Google Ads' ad network type.
- e913b61: Picking a source's own fields, and reading picked dimensions in a team's own fields (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`. Server actions read a source's catalog and check, save, pause and remove picks through the connection's own login, never sending credentials to the browser; a pick something reads can only be paused. A custom dimension's rule, a lookup and a custom metric's filter can read a picked dimension such as `ga4.custom_event.form_id`, which the Fields page's editor now lists among the brand's dimensions.
- c1577a3: A source's picked fields in reports and targets (ADR 0044, Stack A step 7), behind `BACKCAST_SOURCE_FIELDS`. The report builder lists picked metrics under their source and picked dimensions among the breakdowns and filters, and reports name both by their platform's labels. A module whose values overlap by a picked dimension shows no total row, on the page or in its CSV file, and says why; one an account left out by not picking the dimension names that account. Targets can be set on picked metrics, paced when they add up over days. The demo picks an invented GA4 quote value.

### Patch Changes

- 5982125: Blends have a unit (ADR 0044, Stack B step 4): migration 0088 adds it, fills it in for existing blends from their parts (a sum is its parts' unit; a ratio times 100 a percent; an amount over anything else an amount; any other ratio a plain ratio), and requires it of a calculated blend. The semantic layer's blend check works it out where it can and takes the team's choice for a quotient or product. `meta.blends` gives each blend's `unit`, and a change of unit is in the blend's change log.

  Upgrade: none

- 9101414: Calculated blends (ADR 0044, Stack B step 3): a blend can now be built from a custom metric's filtered and calculated steps over any metric of more than one source, rates, blends and custom metrics included. `checkBlendDefinition` checks one on save as a custom metric is checked (loops through custom metrics and blends, units, rates, numbers, filters), and refuses one that reads a single source, which is a custom metric. Its parts are the metrics its own steps read, each answered under the filters above it, beside its value. A blend that another blend reads can't be deleted, only archived.

  Upgrade: none

- 1939243: A funnel never divides one source by another (ADR 0042). With metrics by source, a step shows its share of the step before only when both come from the same source; Google Ads clicks, then Shopify orders, shows both steps with "No share between sources" between them, and the builder says why and points at a ratio blend on the Fields page.

  Upgrade: none

- bb49248: Queries inside one transaction now run one after another instead of together. They share one database connection, and starting a second query while the first is running is deprecated by the Postgres client (the "client.query() when the client is already executing a query" warning) and will be refused by its next major version.
- e41d309: The browser checks read a field catalog (ADR 0044, Stack A step 7): in e2e runs only, the stand-in for Google answers GA4's metadata and compatibility check and Google Ads' field service for the demo's property and account, which are reached through a stand-in login that's never stored. The source fields check now searches the catalog, picks a field, sees it backfilling and removes it. The catalog's Add and Cancel bar no longer lets rows show beneath it.
- 41d7329: The connector SDK gains the `fields` capability (ADR 0044, Stack A step 1): a connector can declare its platform's field families, list the account's catalog, check a pick before it's saved and read picked fields as long rows. The SDK plans each read, lands the rows (zeros dropped, long values cut, email-shaped values redacted, 2,000 values a pick a day with the tail folded into `(other)`, a `sum` added and any other metric never added) and keeps each pick's own backfill, so a new pick loads its year without re-reading the others. A stream can list the config keys it reads (`readsConfig`), and a config change resets only the streams reading a changed key; changing the picks resets none. Connecting an account again keeps its picks. Nothing reads picks yet: GA4 and Google Ads implement the capability in later steps, behind `source_fields`.
- e8a5fae: Templates and older report versions move to sources when used (ADR 0042), behind `BACKCAST_SOURCED_METRICS`. A report made from a template saved before metrics by source, an older version restored, or a host template's new version taken is moved to the brand's sources at once, as Backcast, with the same blends offered as the move of saved reports; Add tab shows a page template as it would read for the brand.

  Upgrade: none

- Updated dependencies [5982125]
- Updated dependencies [9101414]
- Updated dependencies [6048eaa]
- Updated dependencies [0418167]
- Updated dependencies [317831c]
- Updated dependencies [bf21b27]
- Updated dependencies [aea2c21]
- Updated dependencies [419f12b]
- Updated dependencies [3755d5f]
- Updated dependencies [e0dd873]
- Updated dependencies [db9771f]
- Updated dependencies [fcb2fa8]
- Updated dependencies [f8b577a]
- Updated dependencies [ef41507]
- Updated dependencies [4e54342]
- Updated dependencies [11a12c6]
- Updated dependencies [b2e0378]
- Updated dependencies [674251d]
- Updated dependencies [2dd9e6b]
- Updated dependencies [bb49248]
- Updated dependencies [a09cf1f]
- Updated dependencies [91a3f43]
- Updated dependencies [78ada0b]
- Updated dependencies [311269b]
- Updated dependencies [a80c029]
- Updated dependencies [e913b61]
- Updated dependencies [9a924d1]
- Updated dependencies [2b68136]
- Updated dependencies [d5feecf]
- Updated dependencies [c1577a3]
- Updated dependencies [41d7329]
- Updated dependencies [1d2db8d]
- Updated dependencies [0c8c3e0]
- Updated dependencies [e8a5fae]
  - @backcast/core@0.16.0
  - @backcast/db@0.16.0
  - @backcast/semantic@0.16.0
  - @backcast/reporting@0.16.0
  - @backcast/ai@0.16.0
  - @backcast/demo@0.16.0
  - @backcast/connectors-sdk@0.16.0
  - @backcast/connector-ga4@0.16.0
  - @backcast/connector-google-ads@0.16.0
  - @backcast/auth@0.16.0
  - @backcast/goals@0.16.0
  - @backcast/plugin-api@0.16.0
  - @backcast/connector-choozle@0.16.0
  - @backcast/connector-csv@0.16.0
  - @backcast/connector-gsc@0.16.0
  - @backcast/connector-hubspot@0.16.0
  - @backcast/connector-klaviyo@0.16.0
  - @backcast/connector-linkedin-ads@0.16.0
  - @backcast/connector-merchant-center@0.16.0
  - @backcast/connector-meta-ads@0.16.0
  - @backcast/connector-sheets@0.16.0
  - @backcast/connector-shopify@0.16.0
  - @backcast/connector-tiktok-ads@0.16.0
  - @backcast/connector-youtube@0.16.0
  - @backcast/plugins@0.16.0
  - @backcast/branding@0.16.0
  - @backcast/ui@0.16.0

## 0.15.0

### Minor Changes

- 62e959f: Settings → Apps is a table of platforms, one row each (Choozle, CSV file, Google, HubSpot, Klaviyo, LinkedIn, Meta, Shopify, TikTok) with the connectors it covers and where it stands: how many apps are set up, the server's own Google client, no app yet, or no app needed. A row opens to its apps and the form to add one, and any number can be open at once. A link to `#<platform>` opens that row.
- 1034070: The Apps page no longer lists how each connector connects: that lives in the docs now, as a **Ways to connect** section on each connector's page, the recommended way first. Each platform's row on the Apps page links to those sections.
- 0f87995: The assistant names sources and never blends them (ADR 0042, step 8), behind `BACKCAST_SOURCED_METRICS`. Its prompt tells it to name the source of every number, never to add sources together, and to state a team's blend as the team's blend, by its label, with its parts and their sources. The number check enforces it: a number made by adding sources is flagged however it's worded, and so is a blend's number in an answer that doesn't call it a blend with its parts' sources. The chat says why each number is marked.
- dac2484: Ready-made blends (ADR 0042, step 5): behind `BACKCAST_SOURCED_METRICS`, Backcast offers a brand total ad spend, whole-store ROAS (MER) and cost per order, built only from the sources it has, each time it gains a source. An offer is only a suggestion: it shows its parts on the Fields page and stays off until an owner or admin accepts it, which makes it the brand's own blend, or declines it.
- eb20048: Blends know the targets that read them (ADR 0042, step 7), behind `BACKCAST_SOURCED_METRICS`. Accepting a ready-made blend points the brand's targets that were waiting for it, on the total it stands for, at the blend. A blend a target reads can't be deleted, and the Fields page offers **Delete blend** for one nothing reads.
- 2323573: Build and edit blends on the Fields page (ADR 0042, step 4, second part): behind `BACKCAST_SOURCED_METRICS`, owners and admins make a sum or a ratio from parts, each one metric from one of the brand's sources, checked against the catalog before it's saved. A blend can be saved as a workspace template, and any brand can add a copy of a template.
- 430dba1: Blends on the Fields page (ADR 0042, step 4, first part): behind `BACKCAST_SOURCED_METRICS`, the Fields page lists a brand's blends, each with its value over the last 30 days and every part beside it, who made and last changed it, and its change log. Owners and admins archive and restore them.
- cf269cd: Connect Google picks every product's accounts on one page: after the one Google sign-in, each signed-in product's accounts are listed together, and one Connect makes every ticked account its own connection, landing on the brand's Connections. One product failing stops none, and the page says how each went.
- 66275d3: Connect Google: tick the Google products to connect for a brand (GA4, Search Console, Google Ads, YouTube, Merchant Center, Sheets), with the ones already signed in marked, and sign in with Google once for all their permissions. Each product Google allowed gets its login and goes on to its account picker; one whose permission was unticked on Google's screen is skipped with a plain message and a way to ask again. Each product's own Connect page still works, and links here with that product ticked.
- 536893e: Owners and admins can hide a connector for the workspace from Settings → Apps, with a switch per connector in its platform's row. A hidden connector leaves every brand's **Add a connection** list, which says how many are hidden. Connections already made with it keep syncing and showing everywhere, and the switch says so before and after. Every connector shows until hidden. Migration 0081 adds `hidden_connectors`, behind row level security.
- 3467998: Google sign-in asks with incremental authorization (`include_granted_scopes`), so a Google product added later extends the same grant, and reads back the scopes Google granted. They're recorded on the login (`logins.granted_scopes`, migration 0080), and a sign-in whose product box was unticked on Google's screen adds nothing and says so plainly.
- 572b319: A connector's `ctx.http` reaches public addresses only (ADR 0040). The connector SDK's new
  `@backcast/connectors-sdk/egress` export, `guardedHttp`, sends with undici's own fetch through a
  pool that checks the address each connection actually goes to, on every redirect and for an address
  written in the URL, and refuses private, loopback, link-local and cloud metadata addresses. The
  worker and the web app's connect flow hand it to every connector, and the CSV connector now sends
  through `ctx.http` instead of a guard of its own. `BACKCAST_EGRESS_ALLOW` lists addresses and CIDR
  ranges on a self-hoster's own network that connectors may reach as well.

  Upgrade: if you set `BACKCAST_CSV_ALLOW_PRIVATE=on` to read CSV files from your own network, list
  those servers' addresses in `BACKCAST_EGRESS_ALLOW` instead, on the web app and the worker, such as
  `BACKCAST_EGRESS_ALLOW=192.168.1.20`. `BACKCAST_CSV_ALLOW_PRIVATE=on` still works in this release,
  with a warning at startup, and goes in the next minor release. A `BACKCAST_EGRESS_ALLOW` entry that
  isn't an address or range stops the web app and the worker at startup, as does
  `BACKCAST_E2E_FAKE_GOOGLE=on` with `NODE_ENV=production`: that flag is for browser checks only.

  Security: CSV links can no longer reach a cloud metadata address that sits in public address space.

- f08cc25: Settings > MCP turns the MCP server on and off for a workspace. Turning it on asks what the key reads (all brands or one) and makes a dedicated read-only MCP key, shown once with the server URL and copy-ready setup for Claude Code, Cursor and Claude Desktop. **Make a new key** replaces it; **Turn off** revokes it, and `/mcp` then answers 403 to every key of the workspace, though the same keys keep working with `/v1/query`. Migration 0082 adds `workspaces.mcp_enabled` (off for new workspaces, on for existing ones with a live API key, so nothing that works today stops) and `api_keys.purpose`.
- d3c94f6: MCP names sources and blends (ADR 0042, step 8), behind `BACKCAST_SOURCED_METRICS`. With a brand, `list_metrics` gives each metric the sources the brand has for it, and lists the brand's sources and its blends with their parts. `target_pacing` names each target's source, gives a blend's target its parts and their values, and says in words why a target on several sources added together isn't measured. The server's instructions and the tools' descriptions say Backcast never adds sources together on its own, and that a blend is the team's, with its parts. Every new field is optional, and with the flag off the tools answer as before.
- 1b9ca86: Sources in query answers (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: `meta.sources` names each source a sourced query read and its connections, `group_by` and `filter` take `connection`, bare keys warn `source_required` with the sourced keys the brand has for them, and a sourced key for a platform that never reports the column, such as `thruplays@google-ads`, is refused.
- 41ecdb0: Reports read sources and blends (ADR 0042, step 6), behind `BACKCAST_SOURCED_METRICS`: a module takes metrics with their source (`spend@meta-ads`) and a team's blends, each labeled with its source ("Spend · Meta Ads"), and a blend is marked **Blend** with its parts one step away. The builder lists metrics by source, then blends; a CSV names each source and puts a blend's parts beside it. A blend a report reads can't be deleted, only archived.
- a120052: Saved reports move to sources (ADR 0042, step 9), behind `BACKCAST_SOURCED_METRICS`. When the app starts with it on, each brand's reports are moved once, as Backcast: a metric that read one source now names it, and one that added several shows them side by side with the blend that would add them back up offered in its place, the old total beside it. Accepting the blend puts it where the metric was; declining keeps the sources side by side. A Dashboard nobody edited follows the brand's sources.
- 4ed98fa: Targets move to sources (ADR 0042, step 9), behind `BACKCAST_SOURCED_METRICS`. The move that runs when the app starts with it on now takes each brand's targets too, as Backcast, with each change in the target's log: a target that read one source is set on it, one that added several waits for the blend offered for it (cost per lead and cost per new customer included), and an effort's target reads the platforms of its campaigns. Accepting any blend Backcast offered points the targets that waited for it at the blend.
- d976f78: The move to sources says what it did (ADR 0042, step 9), behind `BACKCAST_SOURCED_METRICS`. A module that now shows a metric's sources side by side says which sources Backcast used to add together, and that accepting the blend on the Fields page keeps the total. An offer the move made shows what the old total was. A report's History and a target's History name Backcast's own changes.
- 124b783: The Overview and the starters read the brand's sources (ADR 0042, step 6), behind `BACKCAST_SOURCED_METRICS`: one-source numbers as before, a key number and a campaigns table per platform where there are several, and the ready-made blends offered on the Overview, each with its parts, until the team accepts one. A Dashboard nobody edited follows the sources the brand gains and the blends it accepts.
- 2a2f340: Targets read one source or a team's blend (ADR 0042, step 7), behind `BACKCAST_SOURCED_METRICS`. A new target picks a metric under the source it reads, or a blend, and says so ("spend from Meta Ads"); a blend's target is marked **Blend** and lists each part's value. A target set before on a metric that adds several sources together isn't measured, and says which sources it added, until the team sets one on a source or a blend. MCP's `target_pacing` gives that as `source_required`.

### Patch Changes

- c6b3a10: The account picker is clearer about what it will do. An account the brand already has is marked **Connected**, and one this login already serves can't be ticked or counted again. **Connect accounts** stays off, with the reason beside it, until an account is ticked. When only some accounts connect, the page links to the Connections page, where the ones that did are marked **New**, and keeps the failed ones on screen with their reasons.
- 2ad2ab3: The Assistant button no longer covers what's on a brand's pages. On a phone or tablet it sits in a bar at the foot of the screen that the page scrolls behind, and at any width a control you move to with the keyboard is scrolled clear of it.
- 62964c7: A connection you just added is easy to find: back on the brand's Connections page, the first new one is scrolled into view with focus on its name, each new one is marked **New** with a brief outline, and a toast says what was connected. Before, the page opened at the top, and a new connection that sorted further down the list was out of sight.
- 457ef2b: A new connection's card says its first sync starts on its own within a few minutes, until it has synced. Before, it said only "Not synced yet", which could look stuck.
- 5aae90f: Each key number's trend line sits inside its own tile. On a brand's Overview and in any report's key numbers, the trend line and the target were drawn under the tile, outside its border, where they read as part of the tile below.
- df76c83: The quick start says what it's doing and when it's ready. The container's log now has a short `backcast:` line for each step it takes (passwords and keys generated and where they live, the database created, how many migrations it applied or that the database is up to date, the worker and web app started, whether the demo workspace loads), then `backcast: ready (v<version>). Open http://localhost:3000 …` once the web app answers, or a pointer to `docker logs backcast` if it doesn't within three minutes. The documented command adds `--pull always`, so a machine that pulled `:quickstart` before starts the newest release rather than the cached one, and follows the log until the ready line instead of printing only the container ID.
- 6b6a15f: A report's header buttons are one size. **Share** and **Print or save as PDF** were taller than **Edit** and **Duplicate…** beside them; they're the kit's small button now, as on every other page header, on a saved report, a brand's Overview and a shared report.
- 2ffa356: Saved logins with the same name can be told apart. The saved logins list and the account picker's **Login** line say when each was saved, to the minute, and how many connections it serves. Before, the picker said only "Login: Meta Ads login" when the platform gave no account name.
- 7e4f378: What the move to sources changes is recorded as Backcast's (ADR 0042, step 9, behind `BACKCAST_SOURCED_METRICS`): a report's history entry can be Backcast's own, targets gain a change log (a target pointed at a blend a person accepted is now logged as theirs), an offer the migration makes keeps the old metric it replaces and that metric's value, and each brand's migration is recorded once it's done. Nothing writes these yet but the acceptance of a blend.
- 7115b73: The workspace card at the top of the menu keeps the workspace's name with a brand open. A brand's menu is taller than a laptop screen, and the sidebar squeezed the card until only its small **Workspace** label was left. The card no longer shrinks, and the label is gone: the name is the only word on it.
- Updated dependencies [c6b3a10]
- Updated dependencies [0f87995]
- Updated dependencies [dac2484]
- Updated dependencies [eb20048]
- Updated dependencies [430dba1]
- Updated dependencies [138c7df]
- Updated dependencies [536893e]
- Updated dependencies [3467998]
- Updated dependencies [572b319]
- Updated dependencies [f08cc25]
- Updated dependencies [d3c94f6]
- Updated dependencies [4b7d7ba]
- Updated dependencies [1b9ca86]
- Updated dependencies [41ecdb0]
- Updated dependencies [7e4f378]
- Updated dependencies [a120052]
- Updated dependencies [4ed98fa]
- Updated dependencies [b07f5cb]
- Updated dependencies [124b783]
- Updated dependencies [2a2f340]
  - @backcast/db@0.15.0
  - @backcast/ai@0.15.0
  - @backcast/semantic@0.15.0
  - @backcast/goals@0.15.0
  - @backcast/core@0.15.0
  - @backcast/connectors-sdk@0.15.0
  - @backcast/connector-csv@0.15.0
  - @backcast/reporting@0.15.0
  - @backcast/auth@0.15.0
  - @backcast/demo@0.15.0
  - @backcast/plugin-api@0.15.0
  - @backcast/connector-choozle@0.15.0
  - @backcast/connector-ga4@0.15.0
  - @backcast/connector-google-ads@0.15.0
  - @backcast/connector-gsc@0.15.0
  - @backcast/connector-hubspot@0.15.0
  - @backcast/connector-klaviyo@0.15.0
  - @backcast/connector-linkedin-ads@0.15.0
  - @backcast/connector-merchant-center@0.15.0
  - @backcast/connector-meta-ads@0.15.0
  - @backcast/connector-sheets@0.15.0
  - @backcast/connector-shopify@0.15.0
  - @backcast/connector-tiktok-ads@0.15.0
  - @backcast/connector-youtube@0.15.0
  - @backcast/plugins@0.15.0
  - @backcast/branding@0.15.0
  - @backcast/ui@0.15.0

## 0.14.0

### Minor Changes

- 7c30bcb: Each new account remembers where its sign-up came from: the first-touch `utm_source`, `utm_medium` and `utm_campaign` on the sign-up page's URL, kept in `users.signup_source` (migration 0073), or null when it had none. Sign-ups through Google and Microsoft keep them too, carried across the provider's round trip in a short-lived cookie. The app shows it nowhere; a host plugin reads it with `signupSource(tx, userId)` from `@backcast/db`, as `backcast_system`, a stable contract like `lastActive`.
- ffb330a: A plugin can resend a verification email or an invitation for a host's support staff, through `core.support` in its `start`: `resendVerification(userId)` and `resendInvitation(workspaceId, invitationId)`. Each sends the same email the app sends, within the same hourly limits, and nothing a customer sends can reach them. An invitation sent again is replaced by a new one, whose link works for seven days; its id comes back as `invitationId`.
- 409e25e: The worker records each run of a connection's sync job in a new `sync_runs` table (migration 0074): when it started, and whether it succeeded or failed and when. A host plugin reads each workspace's sync backlog and sync minutes with `syncJobs(tx, { workspaceId?, since })` from `@backcast/db`, as `backcast_system`, without reading pg-boss's tables. It's a stable contract like `lastActive`, and it includes the jobs still queued. Runs are kept 35 days after they end, and the daily sweep deletes them after that.
- 7b87162: A workspace can be scheduled for deletion (ADR 0039). While scheduled it's locked: its API keys, share links and invitations stop working and nothing syncs. When its time comes, the worker shreds its data keys and stored credentials, deletes its warehouse rows a connection, table and month at a time, then the workspace, its jobs and the accounts of people left in no workspace, keeping only a tombstone with no client data. Owners are emailed when deletion is scheduled and when it's done. Migration 0075 adds the schedule to workspaces and the `workspace_deletions` tombstone.
- 290c3f5: Owners can delete a workspace from Settings > Workspace (ADR 0039). They must have signed in within the last 15 minutes and type the workspace's address to confirm. The workspace is locked at once and deleted after 7 days. Until then every page shows when it goes, owners can cancel, and other members can leave. While it's locked, changes, the assistant, report exports, connecting accounts and sessions as a member are refused.

### Patch Changes

- 1a0c15f: The docs site can be built with a host's own sections added from `apps/docs/content/overlay/`. They join the sidebar before Roadmap, pages can carry an `editions` badge, and the build fails when an overlay page would take a core page's URL.
- 406d3f1: A plugin can start a session as a member (`sessions.operateAs`) from the worker as well as the web app. The link's host comes from the install's settings (`BACKCAST_BASE_URL` and `BACKCAST_WORKSPACE_DOMAIN`), built by `@backcast/core/hosts`, and both processes start a session through one `beginOperateAs`, with the same checks: https except on localhost, the host's `onOperateAs` before the link is returned, and the TTL.
- 73372ad: `@backcast/plugin-api` re-exports a brand's theme derivation from `@backcast/branding`: `brandTheme`, `themeCss`, `tileColors` and `THEME_TOKENS`, with their types. A plugin that draws a brand's colors gets exactly what the brand's pages show, without importing another core package.
- 4d76e34: Docs: how an owner deletes a workspace, what happens during the 7 days before it goes, and how long it stays in self-hosted backups.
- b62c06b: A host plugin can delete a workspace for its own processes, with no signed-in session, through `core.workspaces.deleteWorkspace` and cancel one with `core.workspaces.cancelWorkspaceDeletion` (ADR 0039). Both are offered in the web app and the worker.
- Updated dependencies [406d3f1]
- Updated dependencies [73372ad]
- Updated dependencies [7c30bcb]
- Updated dependencies [ffb330a]
- Updated dependencies [409e25e]
- Updated dependencies [b62c06b]
- Updated dependencies [7b87162]
- Updated dependencies [290c3f5]
  - @backcast/core@0.14.0
  - @backcast/db@0.14.0
  - @backcast/plugin-api@0.14.0
  - @backcast/auth@0.14.0
  - @backcast/ai@0.14.0
  - @backcast/reporting@0.14.0
  - @backcast/semantic@0.14.0
  - @backcast/demo@0.14.0
  - @backcast/goals@0.14.0
  - @backcast/plugins@0.14.0
  - @backcast/connector-ga4@0.14.0
  - @backcast/connector-gsc@0.14.0
  - @backcast/connector-hubspot@0.14.0
  - @backcast/connector-klaviyo@0.14.0
  - @backcast/connector-merchant-center@0.14.0
  - @backcast/connector-youtube@0.14.0
  - @backcast/branding@0.14.0
  - @backcast/connectors-sdk@0.14.0
  - @backcast/connector-choozle@0.14.0
  - @backcast/connector-csv@0.14.0
  - @backcast/connector-google-ads@0.14.0
  - @backcast/connector-linkedin-ads@0.14.0
  - @backcast/connector-meta-ads@0.14.0
  - @backcast/connector-sheets@0.14.0
  - @backcast/connector-shopify@0.14.0
  - @backcast/connector-tiktok-ads@0.14.0
  - @backcast/ui@0.14.0

## 0.13.0

### Minor Changes

- 1993eb6: Ad platform detail below the campaign (ADR 0035). The ad connectors read more of each account, and reports split ad metrics by ad group, ad, device, keyword and search term.

  What each connector now reads:

  - **Google Ads**, every 6 hours: performance by ad group, Performance Max asset group, ad and device, with ad names, types and landing pages; keywords with their match types; search terms, Performance Max's too, capped per ad group and day with the rest folded into one row; and conversion actions by ad group. Campaign totals add all and view-through conversions, cart data revenue, engagements, and video views and watch depth; video counts and engagements stay empty on campaign types that can't serve video, where Google reports 0. Search impression share is kept as the eligible and lost impressions behind it, marking days Google reported only as "under 10%" or "over 90%".
  - **Meta Ads**: ad sets, ads with their format and landing page, devices, actions by ad and by device, and video plays at every level.
  - **TikTok Ads**: ad groups, ads with their format and landing page, conversions by ad, and the 25%, 50% and 75% watch counts.
  - **LinkedIn Ads**, every 6 hours: each ad (creative) per day, with spend, impressions, clicks, video views and conversions, and its name, format, status and landing page. Campaigns and ads also read how far video plays got (25%, 50%, 75%, the end), and each campaign's group is kept. LinkedIn has no ad groups, so its ads have none.
  - **Choozle**: ad groups (line items) and their pixel conversions, from the report it already reads.

  Migration 0065 adds the tables and columns. LinkedIn's landing page clicks and TikTok's 2-second, 6-second and complete video views also fill in from data Backcast already holds.

  New breakdowns, in queries and in the report builder: Ad group, Ad, Ad format, Landing page, Device, Keyword, Match type, Search term and Campaign group (`ad.ad_group`, `ad.ad`, `ad.ad_type`, `ad.landing_page`, `ad.device`, `ad.keyword`, `ad.match_type`, `ad.search_term` and `ad.campaign_group`). Ad groups and ads with the same name are one row. Ad conversions, ad leads, link clicks, post engagements, appointments, and attributed orders and revenue split by ad group, ad and device, and Google's own conversions by every ad breakdown. A group, ad or device that spent with none of an action shows 0, not no data. A platform a breakdown doesn't cover (such as Meta's purchases by keyword) is left out, with one `not_by_dimension` warning naming it.

  New metrics: Google Ads' all conversions and their value, view-through conversions and cart revenue; 2- and 6-second video views, ThruPlays, video watched to 25%, 50% and 75% and completions, with video view rate, video completion rate and cost per ThruPlay counted only on the rows that report them; and Google's search impression share and the shares lost to budget and to rank. Search impression shares are Google's estimates, so they show with "≈" in reports, the Overview and dashboards and say why on hover, and an `approximate_bound` warning marks days Google reported only as a bound. **Link clicks** also counts LinkedIn's landing page clicks, beside Meta's link clicks.

  The demo workspace has all of it for Google Ads and Meta Ads, including a few days under Google's 10% impression share bound and both platforms' reach per week and month, per campaign and for the account, with each breakdown adding up exactly to its campaigns.

- 1993eb6: Reach and frequency from the ad platforms (ADR 0035). Once a day, Google Ads, Meta Ads, LinkedIn Ads and TikTok Ads read reach (unique people) per Monday-to-Sunday week and per calendar month, with the same period's impressions:

  - Google Ads: for each video, display, Demand Gen and app campaign.
  - Meta Ads: for each campaign and the whole ad account.
  - LinkedIn Ads: approximate member reach, for each campaign and the whole ad account, in UTC weeks and months, with weeks going back about six months, as LinkedIn's daily data does.
  - TikTok Ads: for each campaign and the whole advertiser.

  Reach is kept at the platform's own week or month (migration 0068), and a period's reach is never added to another's, or across campaigns. **Reach** reads it, and the new **Frequency** metric divides the period's impressions by its reach. A row has a value only when it covers exactly one stored week or month of one account, or of one campaign when split or filtered by campaign. Anything wider is null, with a new `not_by_period` warning, never a sum.

- 6d8300f: The assistant opens from a button at the bottom right of every brand page instead of having a page of its own. The chat opens over the page, as a floating panel on wider screens and full screen on a phone, and keeps the conversation as you move between the brand's pages. Each question carries the page it's asked from, so when a question names no period, the assistant uses the Overview's range, the efforts' date filter or the open saved report. The brand menu no longer has **Assistant**; its old address opens the assistant on the brand's Overview.
- 1993eb6: A brand's Overview shows its Dashboard: a saved report made from the new Dashboard starter and published the first time anyone opens the brand (migration 0056). Edit opens it in the report builder. The Reports list pins it first with a badge, it can't be deleted, and resetting it to the starter puts the starter back into its draft.

  The Overview's dates are the Dashboard's controls, so an old Overview link with a range, comparison or metric opens on the Dashboard's defaults. The assistant reads the period from the Dashboard too.

  When a brand's kind of business changes, its Dashboard follows if nobody has edited it: it's reset to the new kind's starter and published. If it was edited, Settings asks whether to keep it or reset it, says what a reset replaces, and keeps the old one in History.

- 92cc6e7: A brand can have a logo, a PNG, JPEG or WebP up to 512 KB, uploaded under Logo in its Settings, with a background color for a logo drawn in white. It shows in the brand switcher, the Brands list and the brand's share links, is kept in the database (so it's in every backup), and is deleted with its brand.
- 1993eb6: A brand can have its own accent color, a preset or a custom color, under Theme in its Settings. Its pages, menu, reports and share links take it, in light and dark mode (ADR 0029): the color theme is derived from the one accent, with text contrast checked to WCAG AA and six chart colors that stay distinguishable with normal vision and with red-green color blindness. Migration 0057 adds the brand's accent, logo background and logo table.
- 4903331: The Apps page says how each connector connects: every way in (one app for every brand, an app per brand, a pasted token, a key or a link), the recommended one first, with a line of guidance for each. Each platform card names the connectors its apps serve.
- 3b9cc7c: Connectors can pseudonymize a person's platform ID with `ctx.pseudonymize(id)` (ADR 0034). It returns the lowercase hex HMAC-SHA256 of the ID under a key for the workspace, which the runner derives from the workspace's earliest data key; the connector never sees the key. The same ID gives the same pseudonym in every connection of a workspace, one that can't be linked to another workspace's, and it survives data key and master key rotation.

  The SDK's `testContext` pseudonymizes under a fixed `TEST_PSEUDONYM_KEY`, or under `pseudonymKey` to stand in for another workspace. The change is additive: no existing connector changes.

- d3ebc68: Anyone signed in can open the demo workspace, as a member, while the install has it loaded: home and the workspace list offer it to everyone not in it yet, not only to people with no workspace. The demo's members see only themselves on its Members page, and "Demo member" wherever a page names who saved something.
- 19a46a5: A field's rule can match when any of its conditions is true, not only all of them, and can hold a group of conditions that combines its own way, such as "platform is Google Ads, and the name contains brand or search". Rules saved before keep matching as they did.
- aaff27e: A first-login walkthrough: the first time someone opens a workspace, a short dialog explains how Backcast works (brands, connections, the Overview, engagements and targets, reports, the assistant, and Settings for owners and admins). Skip, Close or Escape closes it at any step, and it doesn't open by itself again; **How Backcast works** in the menu opens it any time. Migration 0055 records on each account whether its person has seen it, and everyone with an account before this release counts as having seen it.
- f27bdb0: GA4 loads and reports items and users (ADR 0033).

  Items: items viewed, added to cart, checked out and purchased, item revenue and the item view-to-purchase rate, by product, for each day's 2,000 most viewed items. They split by the new `web.item_name`, `web.item_brand` and `web.item_category` dimensions.

  Users: users, total users and returning users, as GA4 counts them for a whole day, a Monday-to-Sunday week or a calendar month, by channel group and for the whole property. A person who visits on two days is one user, so users are never added up across days or channels: any other span has no value, and a new `not_by_period` warning says why.

  Migration 0066 adds the four tables, with row level security. The demo store has all of it.

- c272583: GA4 loads and reports much more of a property's data (ADR 0033).

  The sessions report adds new users, events, add-to-carts, checkouts, purchases, purchase revenue and event value, and five new streams split the same sessions by campaign, by device and new or returning, by landing page, by page and by event name. Paths are stored without query strings, and pages and landing pages keep each day's 2,000 biggest, with the rest folded into one row. Migration 0063 adds the columns and tables, with row level security, and has every GA4 connection load its last year of sessions again so the new columns have history.

  New metrics: new users, events, add-to-carts, checkouts, site purchases, purchase revenue and event value, with bounce rate, average engagement time per session, views and events per session, add-to-cart, checkout, site conversion and cart-to-purchase rates, average purchase value, revenue per session and new user share. Funnel rates count only sessions on rows that report the funnel, so days loaded before this release don't pull them down. Times show as minutes and seconds.

  Queries and reports group and filter by `web.campaign`, `web.device`, `web.new_vs_returning`, `web.landing_page`, `web.page` and `web.event_name`, read only when a query asks for them. A filter value, in a query, a report module or a report control, can now be up to 500 characters, for long page paths. The demo store has all of it.

- 08229ec: Google Ads no longer uses developer tokens, which Google retired on September 9, 2026. Backcast never sends one, even from a login saved with one, and the connector's credentials no longer include one. Migration 0069 deletes the developer tokens still stored under Apps and makes every platform app's client ID required; the Apps page no longer lists developer tokens.

  Google Ads access now comes from the access level of the Google Cloud project behind your Google client. A project with only Test access (`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`) now fails with a message saying the project needs Explorer, Basic or Standard access, with a link to Google's access levels page, and connecting through such a project says so instead of listing no accounts. The Add a Google client dialog and the docs explain access levels per Cloud project.

- a5d3994: Klaviyo connects through one app for every account: add a Klaviyo OAuth app under Apps once, and each brand's Klaviyo account installs it when someone signs in with Klaviyo (with PKCE). Its tokens refresh hourly; a private API key still works. Migration 0054 adds the `klaviyo` platform app kind. Signing in again through the same app to the same account updates that login.
- bf88b41: Queries and reports can group and filter by a source's own breakdowns (ADR 0032): GA4's session channel group, source and medium (`web.channel_group`, `web.source` and `web.medium`), and Search Console's query and device (`search.query` and `search.device`). In the report builder, a module's breakdown and filters offer them as **GA4 channel**, **GA4 source**, **GA4 medium**, **Search query** and **Search device**, beside platform, campaign and the brand's fields. Devices read as Desktop, Mobile and Tablet, and a filter picker lists at most 500 values.

  A metric whose source lacks the breakdown answers null with `not_by_dimension`, never 0, and the builder says its source doesn't report it. Search Console's query breakdown leaves out the long tail Search Console folds together. A breakdown by one of these that would return more than 100,000 rows (periods times groups) is refused; campaign and custom breakdowns are unchanged. The MCP server's tool descriptions list the new dimensions.

- 796d129: A brand chooses which Google Ads conversion actions count as its **Ad leads**, on its **Conversions** page beside its purchase actions (ADR 0032). Migration 0062 stores the choice. **Ad leads** and **Cost per ad lead** add Google's chosen actions to Meta's and LinkedIn's lead forms, with Google's spend. Until a brand chooses, Google adds no ad leads.
- 1993eb6: The metric catalog gains numbers the platforms already report, read from data Backcast already loads, with no setup (ADR 0032):

  - From the ad platforms: **Ad conversions** and **Ad conversion value** (Google Ads' conversions plus Meta's and TikTok's purchases), **Cost per ad conversion**, **Ad conversion rate**, **Ad conversion ROAS**, **Ad leads** (Meta's and LinkedIn's lead form actions), **Cost per ad lead**, and Meta's **Link clicks**, **Post engagements** and **Appointments scheduled**. Rates count only the spend and clicks of the platforms that report the metric. Ad conversions, their value and ad leads that add up more than one platform's claims in a row warn `attribution_overlap` (LinkedIn's own form fills never overlap).
  - From GA4: **Engaged sessions**, **Site engagement rate**, **Key events** and **Site revenue (GA4)**.
  - From Search Console: **Average search position**, weighted by impressions, where lower is better.
  - From Klaviyo: **Email recipients**, **Email bounces**, **Email bounce rate**, **Email conversions** and **Email conversion value**.

  Breakdowns are stricter about 0, for every metric: a campaign on a platform that doesn't report a metric, or on an account that didn't report that day, has no data for it rather than 0, and a campaign filter that matches nothing in the range is no data, where it was 0. A table that reads only some platforms waits only for those platforms' syncs.

  The intermediate behind average search position is answered by the API but left out of the metric lists in the report builder, targets and the MCP server.

- 5e0337c: Owners and admins see when each member was last active on the Members page, such as "Active 3 days ago" or "Not active yet" (migration 0060). A member's own signed-in page loads, actions and assistant questions count, recorded at most once an hour per person and workspace, in the background so it never slows or fails a request. API keys, share link views and anyone operating as the member don't count.

  A host plugin can read the same times for daily and monthly active users with `lastActive(tx, workspaceId)` from `@backcast/db`, as `backcast_system`. Its signature is kept stable, like the migration exports.

- d57c9a2: Operate as (ADR 0030): a plugin can start a time-limited session as a workspace member, so a host's support staff, or an admin helping a colleague, sees exactly what that member sees.

  - Plugins get `core.sessions`, with `operateAs`, `endOperateAs` and `current`. It's optional on `CoreServices`, so code that builds one still compiles. A new optional host service, `onOperateAs`, hears when each session starts and ends.
  - A session opens from a one-use link that works for 2 minutes, lasts at most 30 minutes, never renews, needs https (except on localhost), and leaves the member's own sign-in alone. Migration 0059 stores sessions, keeping only hashes of the link's and the session cookie's tokens.
  - A session is read only unless the plugin asks for `write`, and even then the server allows only a listed set of changes to a brand's setup and reports. It refuses changes to members and roles, API keys, connection credentials, sharing and billing, adding brands, backfills, deletes, and the member's own settings.
  - Every page shows a banner that can't be closed, with **End session**, and hides the host's own links. Logs scrub a link's token from its path.

- a0f085a: A platform's day counts as the brand's day of the same date, without a warning on every chart (ADR 0028), and the query API no longer returns `time_zone_mismatch`. Instead, the connections list notes a connection whose days are counted in a different time zone from the brand's, the account picker marks those accounts when you connect, and a GA4 connection says how to change the property's time zone. A new docs page, Time zones, explains which sources are exact (Shopify, HubSpot) and why ad and analytics platforms' days can't be shifted.
- 8e5fac0: Reports by country and region (ADR 0031). Backcast now records where sessions, orders and sales happened, at state or province level and never finer:

  - GA4 adds a stream of sessions by country, region and channel group.
  - Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on the order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place.

  Queries group and filter by `geo.country` and `geo.region`: GA4 metrics (all but leads), and Shopify orders, sales and AOV by each order's place. Other metrics answer null with `not_by_dimension`. The report builder offers both as breakdowns, and reports show a country by its name.

  A report chart by country or by state or region can be drawn as a map: one metric shaded on the world by country or on US states, with the largest places listed under it and every place in a table. The outlines (US Census Bureau and Natural Earth, public domain) are served by Backcast itself and fetched only by a page with a map.

  The demo brand's sessions and orders are spread across every US state and a few places abroad.

- 1e6fe89: A saved report of several pages has an **All pages** view, on the team's page and on share links:
  every page in order under its name, each printed on a new sheet.
- 480d422: A report's bars by platform, campaign or a field can show up to four metrics in one unit, side by side or stacked, across or as upright columns, and a breakdown can draw as a pie with each slice's share written on it.
- eeddd9c: Reports have a column module: modules stack inside its width, beside the rest of the page, with an optional rule along its left edge.
- 1479048: A report chart can be a combo: two to four metrics over time on one chart, some as bars and some as lines, like spend as bars with ROAS as a line. Metrics in one unit share an axis and a second unit gets the right axis, never more than two. Its colors come from the brand's chart palette, in light and dark.
- 9f6df42: The report builder's module library shows each kind of module drawn on its tile, in two columns, so the panel reads at a glance. A tile can be dragged onto the page: it lands where it's dropped, between two modules, inside a column, at the end of the page from a strip shown under it, or on an empty tab, with the same marker a moved module shows. It saves and opens its settings, as a click does. Choosing a tile still adds it after the selected module, from the keyboard, a screen reader and a phone.
- 861157b: The report builder is a live canvas: each module on the open tab is drawn as the report draws it, on the brand's real data, half a second after each edit. Select a module to edit it in a panel beside the page (a sheet from the bottom on a phone), where changes apply as you make them; move, duplicate or remove the selected module, or drag one into place. From 1024 px wide, the selected module has handles on its right and bottom edges to set its width (snapping to the six widths) and height (one to four rows), by mouse, touch or the arrow keys. New modules start with the brand's headline metrics, so they draw straight away.
- 265d003: A report can show a scorecard: one metric on its own tile, with its change, the days it covers, and optionally its trend line and target. Give each its width to lay out a block of headline numbers.
- b2896b6: The report builder's panel offers a section heading: a heading with an optional subtitle, to start a section of a report.
- e9b07ac: The report builder's tabs are a strip above the page, as readers see them, with the open tab's
  actions under it. A tab can be duplicated: the copy has the same modules and goes right after it.
- 6929e9d: A report table can sort by any column, shade its cells by value, show the change in its own column as a percent or a difference, rename its columns, and write each metric short or with set decimals.
- 3318732: New report and Add tab show a gallery of cards, one for Blank, each starter and each saved or library template, each drawn as its first page: modules as blocks on the 12-column grid, marked with their kind. One click makes the report or adds the tab, and an empty name takes the card's.
- 13884ad: Saved reports are always on, and they're the brand's reports: the brand menu has **Reports** and no separate **Report**. `BACKCAST_REPORT_BUILDER` is gone. The old monthly report page redirects to the brand's reports, where it's the **Monthly report** starter; share links already made to it keep working.
- 3b44f04: Share links are made from a saved report, on its own page. A link shows the report's latest published version, with all its pages, the controls the report makes interactive, and shared targets only. The report's page lists its links to copy or revoke, and deleting a report stops them.

  The brand Overview no longer has **Share**, and the brand's **Sharing** tab is gone (its address opens Reports). Brand links made before keep working until revoked, listed under **Older brand links** on the Reports page.

- ddad6d3: Distinct customers and cohorts from Shopify (ADR 0034). Shopify orders and their sales now keep a pseudonymous customer key: the workspace's keyed hash of the customer's Shopify ID. The ID itself is never stored.

  The connector reads the customer only where the app was granted the optional `read_customers` scope. A shop that refuses level 1 protected customer data loads its orders with no key, as it already does without addresses. Guest checkouts and test orders have no key.

  New metrics:

  - **Customers** and **Returning customers** count each customer once per period and group, across a workspace's stores, never by adding up the days' counts.
  - **Orders per customer**, **Revenue per customer** and **Returning customer share** are built from them and from the orders and net sales that have a customer key, so guest checkouts are left out of both parts.

  A new dimension, `customer.cohort`, is the month of a customer's first order.

  Shopify's `customers/redact` webhook now erases the customer in the workspace at once: their pseudonym is cleared from every order, sale line and raw row, and kept on an erasure list so later syncs and reloads land them as nobody. `customers/data_request` logs how many orders hold the pseudonym.

  Migration 0070 adds the customer key to Shopify sales, workspace-wide customer indexes and the erasure list. It also builds an index on `raw.records`, which Postgres can't build concurrently on a partitioned table, so on a large raw table, raw writes wait while it builds.

- a57657c: Shopify orders and their sales now record new vs returning customers and where the order came from (ADR 0034). New vs returning comes from Shopify's customer order index, so no customer ID is read. Each order also keeps its sales channel, first discount code, and the last visit before it: landing page path, referring host, visit source and UTM tags. Migration 0067 adds the columns to Shopify orders and sales.

  New metrics: new and returning customer orders, new and returning customer revenue, returning customer rate and cost per new customer.

  Orders and sales split and filter by `order.customer_type`, `order.sales_channel`, `order.discount_code`, `order.landing_page`, `order.referring_site`, `order.visit_source` and `order.utm_*`.

  Syncs read orders in smaller pages (100, down from 250). Orders loaded before the upgrade have none of this until the next full reload. The demo store's orders carry it.

- c277224: Shopify sales lines keep the product they sold (ADR 0034): the title and variant as sold, the vendor, the SKU and the product type (migration 0064). Queries, reports, the MCP server and the assistant can split and filter sales, discounts, returns, taxes and units by `product.title`, `product.variant`, `product.vendor`, `product.type` and `product.sku`. Orders and AOV answer null with a `not_by_dimension` warning. Syncs read sales in smaller pages (25 orders, down from 40). Sales loaded before the upgrade have no product until the next full reload. The demo store sells a small coffee catalog.
- 53a12ab: New Shopify metrics: taxes, shipping, total sales, units sold, units returned, net units sold and units per order (ADR 0034). They're read from the sales lines already loaded, so no resync is needed. Taxes and shipping net out returns. Total sales is net sales plus shipping, duties, fees and taxes, as Shopify's sales report counts it.
- 65aaf1a: Backcast tells you when a new version is out. Once a day the worker checks GitHub's public releases, sending nothing about the install (migration 0058). Owners and admins then see a notice when a newer release is out, with links to its release notes and the upgrade guide. A release after a security fix shows as a warning that can only be put off until the next day, and workspace owners get one email about it when email is set up. Set `BACKCAST_UPDATE_CHECK=off` to turn the check and the notice off.

  Upgrade: none

- fb486e1: The workspace's menu is now Brands, Health and Settings. Settings holds Members, Apps, API keys, AI and Notifications as tabs, at the same addresses as before.
- 1993eb6: A YouTube connector, and organic social reporting (ADR 0022). Connect a YouTube channel by signing in with Google through one of the workspace's Google clients and picking the channel, or by pasting a client and refresh token. YouTube is listed under Apps beside the other Google connectors, and its docs page covers setup and what it loads. For one channel, it reads:

  - daily views, watch minutes, likes, comments, shares, and subscribers gained and lost, in Pacific days, restated for 60 days;
  - each day's top 200 videos, with titles, formats (video, Short or live) and lengths, and an `(other)` row for the rest of the day;
  - each day's views and watch time by traffic source and content type, restated for 60 days;
  - the channel's subscriber and public video counts, as read each day.

  The data lands in new organic social tables that every organic social source will share (migrations 0071 and 0072): accounts, posts, each account's daily totals, a daily breakdown by post that still adds up to the totals, traffic sources, and a daily snapshot of follower and post counts. A figure a platform doesn't report is empty, never 0.

  New metrics: social impressions, video views, watch time, clicks, likes, comments, shares and engagements; follower gains, paid gains, losses and net change; and the follower count, which adds up each account's latest count in the period. Average view duration and social engagement rate count only the rows that report both their parts. A value that includes YouTube's rounded subscriber count carries a `rounded_count` warning. Video views, watch time and average view duration split by the new `social.traffic_source` and `social.content_type` dimensions.

  The demo workspace has a YouTube channel: a year of long-form videos, Shorts and live tastings, with traffic sources, each day adding up exactly to the channel, and a rounded subscriber count.

### Patch Changes

- 7668e5d: The brand switcher's list no longer ends with an All brands link: the workspace's Brands link in the menu already opens the whole list.
- 97d4e6b: The quick start loads its demo safely on slow machines. A demo load that runs past five minutes is
  no longer given up on and started again from the beginning: the running load keeps its job alive,
  and a retry waits for a load still in progress and then finds the demo loaded instead of loading
  it a second time.
- 3781002: A host's `workspaceLinks` can give each link an `icon` from a fixed set (`HOST_LINK_ICONS`): account, billing, plan, help, support, docs, settings, chart, mail or external. The menu shows it before the link's label, in the style of its own items. A link without an icon, or with a name outside the set, shows as before.
- 222b06a: Redirects to sign-in and back from connecting an account go to the install's public address (`BACKCAST_BASE_URL`), not the address the server binds, so the quick start no longer sends you to `http://0.0.0.0:3000` after connecting a Google account.
- 8b187d5: Adds `Select` to `@backcast/ui`: a native select with the kit's chevron, clear of the right border, and the kit's focus, invalid and disabled states. Every select in the app uses it.
- 483bf48: The docs and the app are written in US English throughout ("organize", "color", "behavior"), and a lint check keeps British spellings out.
- dd365c0: The workspace card at the top of the menu puts the workspace's name first: larger, across the card's full width, wrapping to two lines and then ending in an ellipsis with the whole name in its title, so a long name never overflows. The card still opens the workspace list to switch.
- Updated dependencies [1993eb6]
- Updated dependencies [1993eb6]
- Updated dependencies [6d8300f]
- Updated dependencies [1993eb6]
- Updated dependencies [92cc6e7]
- Updated dependencies [1993eb6]
- Updated dependencies [3b9cc7c]
- Updated dependencies [97d4e6b]
- Updated dependencies [19a46a5]
- Updated dependencies [aaff27e]
- Updated dependencies [f27bdb0]
- Updated dependencies [c272583]
- Updated dependencies [08229ec]
- Updated dependencies [3781002]
- Updated dependencies [a5d3994]
- Updated dependencies [bf88b41]
- Updated dependencies [796d129]
- Updated dependencies [1993eb6]
- Updated dependencies [5e0337c]
- Updated dependencies [7bb4a87]
- Updated dependencies [d57c9a2]
- Updated dependencies [a0f085a]
- Updated dependencies [d75bee8]
- Updated dependencies [8e5fac0]
- Updated dependencies [480d422]
- Updated dependencies [eeddd9c]
- Updated dependencies [1479048]
- Updated dependencies [265d003]
- Updated dependencies [6929e9d]
- Updated dependencies [74b724a]
- Updated dependencies [8b187d5]
- Updated dependencies [3b44f04]
- Updated dependencies [ddad6d3]
- Updated dependencies [a57657c]
- Updated dependencies [c277224]
- Updated dependencies [53a12ab]
- Updated dependencies [65aaf1a]
- Updated dependencies [1993eb6]
  - @backcast/db@0.13.0
  - @backcast/connector-google-ads@0.13.0
  - @backcast/connector-meta-ads@0.13.0
  - @backcast/connector-tiktok-ads@0.13.0
  - @backcast/connector-linkedin-ads@0.13.0
  - @backcast/connector-choozle@0.13.0
  - @backcast/semantic@0.13.0
  - @backcast/core@0.13.0
  - @backcast/ui@0.13.0
  - @backcast/demo@0.13.0
  - @backcast/ai@0.13.0
  - @backcast/reporting@0.13.0
  - @backcast/branding@0.13.0
  - @backcast/connectors-sdk@0.13.0
  - @backcast/connector-ga4@0.13.0
  - @backcast/plugin-api@0.13.0
  - @backcast/connector-klaviyo@0.13.0
  - @backcast/connector-shopify@0.13.0
  - @backcast/connector-youtube@0.13.0
  - @backcast/auth@0.13.0
  - @backcast/goals@0.13.0
  - @backcast/connector-gsc@0.13.0
  - @backcast/connector-hubspot@0.13.0
  - @backcast/connector-merchant-center@0.13.0
  - @backcast/connector-csv@0.13.0
  - @backcast/connector-sheets@0.13.0
  - @backcast/plugins@0.13.0

## 0.12.0

### Minor Changes

- ac3a1d1: A chart's compared period is now a dashed line, so it reads as the comparison at a glance and not only by its paler colour. Charts in saved reports get a legend naming the days shown and the compared days, and the Overview chart's legend shows the dashed line too. `ChartLegend` in `@backcast/ui` draws the key.
- 7c4c407: A HubSpot connector (ADR 0022), connected with a HubSpot service key or a private app's access token. It reads new contacts per day by lifecycle stage and original source, as counts with no contact data; and deals as records, replaced whole when they change and removed when HubSpot archives them. Marketing emails aren't loaded yet (#104). A HubSpot connection counts the brand's reporting days. New catalog metrics: `crm_contacts`, `deals_created`, `pipeline_created`, `deals_won`, `deals_lost`, `deals_closed`, `won_revenue`, `won_deals_with_amount`, `deal_win_rate` and `average_deal_size`. Migration 0042 adds `wh.crm_contact_daily`, `wh.crm_deals` and `wh.crm_pipelines`, and the `hubspot` platform app kind. A group-restated warehouse mapping can now upsert names into a dimension table, as window mappings do. See "HubSpot" in the connector docs.
- 08a9c0a: A report module can carry a subtitle: one muted line under its title, such as where its numbers come from. A text module with only a heading and a subtitle starts a section, such as "Paid media" over "Google Ads and Meta Ads". The subtitle is optional, trimmed, and at most 160 characters.
- 0a80e61: A saved report's line under its controls now says what its days are compared with, such as "Nov 1 – 30, 2026 compared with Oct 1 – 31, 2026", the days its modules were compared with, as the query API answered them. With no comparison, or when its modules differ, it names the days only.
- 979225d: A chart by a breakdown can be drawn as a donut of each value's share of the whole, with a legend of values and shares; up to six slices, the rest summed as Other. Only for a metric that adds up; a rate draws as bars. Adds `donut` to `CHART_KINDS`, with `OVER_TIME_KINDS` and `MAX_DONUT_SLICES`.
- 282735f: Saved reports can be duplicated: **Duplicate…** on a report makes a new, unpublished report from its draft, keeping its template and any lock, and opens it in the builder.
- 95e3dad: A chart can be a funnel: two to four metrics as steps, each with its total for the days and its share of the step before (a ratio of the totals, only between counts). Adds `funnel` to `CHART_KINDS`; a funnel compiles to one total request.
- 5238ea2: Report modules sit on a 12-column grid, with three new widths: two thirds, a quarter and a sixth, so up to six key numbers or small cards share a row on a wide screen. On a tablet a quarter is half the row and a sixth a third; on a phone every module is still full width. Reports saved with full, half or third widths look as before.
- 15ca69a: In the report builder, a module can be dragged into place by its grip on a wide screen, with a line showing where it will land; Up and Down still reorder from the keyboard and on a phone. Adds a `grip` icon.
- d9071e3: A saved report's module can be one to four rows tall on a wide screen, so shorter modules sit beside it; a tall chart over time grows to fill its rows.
- dbfe811: A table by a breakdown can be a pivot: a column per day, week or month and one for each row's total, for one metric, with each period's total in the totals row. Adds `columns` to the table module and the `cells` and `column_totals` query roles; a pivot is never compared. Its CSV has the same grid.

### Patch Changes

- Updated dependencies [b325694]
- Updated dependencies [98bb177]
- Updated dependencies [ac3a1d1]
- Updated dependencies [7c4c407]
- Updated dependencies [08a9c0a]
- Updated dependencies [979225d]
- Updated dependencies [282735f]
- Updated dependencies [95e3dad]
- Updated dependencies [5238ea2]
- Updated dependencies [15ca69a]
- Updated dependencies [d9071e3]
- Updated dependencies [dbfe811]
- Updated dependencies [9c352eb]
  - @backcast/db@0.12.0
  - @backcast/connector-hubspot@0.12.0
  - @backcast/ui@0.12.0
  - @backcast/semantic@0.12.0
  - @backcast/reporting@0.12.0
  - @backcast/auth@0.12.0
  - @backcast/demo@0.12.0
  - @backcast/goals@0.12.0
  - @backcast/plugin-api@0.12.0
  - @backcast/connector-ga4@0.12.0
  - @backcast/connector-gsc@0.12.0
  - @backcast/connector-klaviyo@0.12.0
  - @backcast/connector-merchant-center@0.12.0
  - @backcast/plugins@0.12.0
  - @backcast/ai@0.12.0
  - @backcast/connectors-sdk@0.12.0
  - @backcast/connector-choozle@0.12.0
  - @backcast/connector-csv@0.12.0
  - @backcast/connector-google-ads@0.12.0
  - @backcast/connector-linkedin-ads@0.12.0
  - @backcast/connector-meta-ads@0.12.0
  - @backcast/connector-sheets@0.12.0
  - @backcast/connector-shopify@0.12.0
  - @backcast/connector-tiktok-ads@0.12.0
  - @backcast/core@0.12.0

## 0.11.0

### Minor Changes

- aa44345: The AI assistant's server side (ADR 0024): a turn runs the eight MCP read tools in process, as the person on one brand, plus an exact `compute` tool; every number in the answer is checked against the turn's queries, run again, and flagged when it doesn't trace; conversations are saved privately per person, with a usage row per answer, a rate of 30 questions in 10 minutes and the workspace's monthly token limit. The MCP read tools now take a reader rather than an API key (no change to what they answer), and the data marking moves to `@backcast/core`. Real-model evals run in a manual or nightly "AI evals" workflow when a key is set, never in PR CI.
- 4449bb9: The AI assistant's chat, on every brand's new Assistant tab (ADR 0024). Ask about the brand's numbers. While it works, the chat lists each tool it reads, then shows the answer once its numbers are checked. Each answer is labelled as an AI draft with the model's name, marks any number that couldn't be checked against the data, and shows which tools ran with what input. Your conversations about the brand are private to you, and you can delete them. The assistant is no longer in preview: the `BACKCAST_AI` setting is gone, and the AI settings are always under Workspace > AI. A server that still sets `BACKCAST_AI` can leave it, since nothing reads it.
- 0e198e6: AI provider settings for the assistant (ADR 0024), under Workspace > AI. Owners and admins pick a provider (Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint, with Ollama and LM Studio presets), a model, an optional base URL and monthly token limit, and the workspace's own API key, then test the connection. The key is sealed with the workspace's key, bound to its provider and base URL, never shown again or logged; changing the provider or base URL needs the key again. Base URLs may reach your own network unless `BACKCAST_AI_PRIVATE_URLS=off`, and never a cloud metadata address. Migration 0040 adds the settings, conversation and usage tables. See "Set up the AI assistant" in the docs.
- 1ecc637: A brand's pages move from a row of tabs into the menu. Under the workspace's links, a **Brand** switcher lists the workspace's brands you can open: type to narrow it, use the arrow keys and Enter, and land on the same page of the other brand (its Efforts from another brand's Efforts). Below it, a section headed with the brand's name lists its pages in three runs: results (Overview, Reports, Report), the work being measured (Efforts, Engagements), and setup (Conversions, Fields, Connections, Sharing, Settings). The phone menu has the same three parts, so a brand's pages no longer scroll sideways at 375 px.
- 2211eb7: Add the Choozle connector: daily programmatic campaign spend, impressions and clicks per account,
  summed exactly from Choozle's ad groups and loaded into the same ad tables as the other ad
  platforms, with conversions per pixel, post-click and post-view. Connect by pasting an API
  profile's email and secret key, then pick its accounts. Every Choozle campaign becomes an effort
  after its sync, on the Other channel for now.
- a2c2cbe: Health lists a workspace's connections in a table, 25 to a page, instead of a card for each one. Last synced, the day it's complete through and the last error stay on the row. Load new data, Sync now, Backfill and Open connection sit in an Actions disclosure on the row, so a long list stays scannable and a phone still reaches every action.
- df4016b: A host can offer report templates through the new `reportTemplates` service. They're checked like the workspace's own templates, listed after them under the host's library name in New report and Add tab, and left out if the host fails or takes longer than two seconds.
- 418395b: Add the LinkedIn Ads connector: daily campaign spend, impressions and clicks per ad account, loaded
  into the same ad tables as Google Ads, Meta and TikTok, with website conversions and Lead Gen Form
  leads by type. Workspaces can add LinkedIn apps under Apps and connect ad accounts by signing in
  with LinkedIn or pasting a refresh token, then pick them from the account picker. Every LinkedIn
  campaign becomes an effort after its sync.
- 03a030b: A plugin's `start(core)` runs when the web app and each worker start, with `core.reports` bound to that plugin: it lists the reports made from its templates and proposes their new versions, one workspace at a time.
- b9e60f0: The report builder saves the draft by itself, about a second after each edit and when you leave the page. **Discard draft** puts the draft back to the published version, and **History** lists every save and publish with **Restore**. When someone else saved the report first, saving stops and your changes stay on the page.
- 2940440: Report builder behind `BACKCAST_REPORT_BUILDER=on`: make, edit, reorder and delete a saved report's controls, tabs and modules, with a metric picker over the catalog and custom metrics, and download any data module as CSV.
- ed5637d: Saved reports: download any key numbers, chart or table module as CSV, for the view on screen, with exact decimals and text that a spreadsheet would run kept as text.
- b874c5b: A Monthly report starter: the headline numbers against the month before and a year before, targets, and the first by day. The monthly report page gets **Save as a report** when the report builder is on, making a saved report from it set to that month.
- f427b9b: Starter templates for saved reports: Summary, Site traffic, Paid media, Organic search, Email, Store sales and Leads, written per brand type. New report starts from all the starters that suit the brand, one starter, or blank, and Add tab can start a tab from a starter.
- 943f60d: Reports made from a host's report template remember it, and a locked one keeps to it: the builder offers only the name and the controls' starting values, and owners and admins can Detach it. `hostServiceOwners` names the plugin behind each host service.
- 67a5f7f: A report made from an unlocked template says when the template has a new version: Review changes lists what it would change, Use it puts it in the draft (keeping the report's starting values unless you choose the template's), and Keep mine leaves the draft. History names template updates and removed members.
- da6d552: **Save as a template** in the report builder keeps a page or a whole report for anyone in the workspace to start from, with a name and what it's for. Saved templates show under **Your templates** in New report and Add tab, and on the Reports page, where owners and admins can edit and delete them.
- d646386: Saved reports have a draft and published versions (migration 0044). Saving changes the draft; **Publish** in the builder makes it the next version, and the report's page shows the published version with its number, or the draft marked "Draft, not published" before the first publish. Every save and publish is kept in the report's history. Existing reports are published as version 1, so readers see what they saw before.

  Upgrade: none. The migration publishes every existing report as version 1.

- 0605047: Say when data retention removed the data (ADR 0025). With `BACKCAST_WH_RETENTION_MONTHS` set, a query whose range starts before the first day kept carries an additive `data_retention` warning (`months`, `removed_before`) in the API, MCP and the AI. Dashboards, reports, the report builder's tables and charts say "Removed by the data retention setting (N months)" instead of "No data" for a period entirely past the limit, with a note when a range reaches back past it. A target whose period is entirely past the limit says the same, and one partly past isn't judged, saying which days were removed (`data_retention` in MCP's `target_pacing`, with `retention_months` and `removed_before`).
- f44c353: Share links are on for everyone (ADR 0020). The `BACKCAST_SHARE_LINKS` flag is gone: every brand
  has a **Sharing** tab and a **Share** button on its Report and Overview, and links open their
  read-only page.

  Upgrade: share links are on for every workspace, with no setting to turn them off.
  `BACKCAST_SHARE_LINKS` is now ignored, so you can remove it from your `.env`. Any member can make a
  link; owners and admins see, copy and revoke every link to a brand, and members only their own.

- bbdd92e: Sign-in limits now hold across several web replicas. Sign-in and sign-up attempts per address, failed sign-ins per account and confirmation emails count in a new `rate_limits` table, so two replicas behind a load balancer no longer give each visitor twice the allowance. The limits themselves are unchanged. Keys are stored as an HMAC made with `BACKCAST_AUTH_SECRET`, never as an address or email, and ended windows are deleted as new attempts arrive. Without a database the counts stay in memory, as before. A host plugin can count somewhere else with the new `rateLimiter` host service. Share link pages are still limited per process.

  Upgrade: a new migration, 0048, which the `migrate` step applies. Nothing else to do.

- 3109495: Until 2027-04-01, Connections and Health ask an owner or admin to reconnect a Shopify store whose sign-in still holds a non-expiring token that the next sync can't swap by itself: its app was removed, the connection is paused, or Shopify refused the swap. Signing in again keeps the connection and its history. A pasted token is left as it is.

  Upgrade: nothing to do. Stores whose app is still on the Apps page move to expiring tokens on their next sync; reconnect any store the note names before 1 April 2027.

- 38aaee8: The foot of the menu names the version running ("Backcast v0.10.0", or "Backcast dev" for a build from a checkout) and links its release notes on GitHub. Share links and other public pages don't show it.

### Patch Changes

- 78bdc53: Health: a row's actions open in a full-width row under it, so on a phone the table no longer scrolls sideways; the Actions button is a comfortable tap target; screen readers no longer repeat a connection's last error for every cell; and Sync now's answer comes in a toast, so closing the actions first doesn't lose it.
- 6e6ed69: A Klaviyo connection's conversion metric can now be chosen. Owners and admins use **Conversion metric** on the connection to pick from the account's own metrics. Until now, an account without a "Placed Order" metric couldn't sync at all. Changing the metric reads the connection's history again. When such an account's sync is refused, its card links to the choice.

  Upgrade: none.

- c0f1c0d: The Monthly report starter says what it compares with now that whole months compare with the calendar month before: "the month before", not "the period before".
- 349b9f0: Optional warehouse data retention (ADR 0025). `BACKCAST_RAW_RETENTION_MONTHS` and `BACKCAST_WH_RETENTION_MONTHS` keep the current month and the months before it, 13 or more; unset keeps everything, as before. Once a day the worker drops whole monthly partitions past each limit, through a narrow function only the system role may run (migration 0043), logging each one, and syncs hold a shared lock so it never drops a month being written. Loads never write a month past the limit, and never clear a report month raw can no longer refill. `backcast retention --dry-run` lists what would be dropped and drops nothing. The web app and worker refuse a value under 13 months and warn when report data keeps fewer than 25.
- Updated dependencies [854c3b5]
- Updated dependencies [aedee74]
- Updated dependencies [aa44345]
- Updated dependencies [4449bb9]
- Updated dependencies [0e198e6]
- Updated dependencies [2211eb7]
- Updated dependencies [2723f17]
- Updated dependencies [f8d9417]
- Updated dependencies [df4016b]
- Updated dependencies [6e6ed69]
- Updated dependencies [418395b]
- Updated dependencies [c0f1c0d]
- Updated dependencies [6dbf5c3]
- Updated dependencies [03a030b]
- Updated dependencies [b874c5b]
- Updated dependencies [f427b9b]
- Updated dependencies [943f60d]
- Updated dependencies [b861f6e]
- Updated dependencies [2cf30b2]
- Updated dependencies [67a5f7f]
- Updated dependencies [254e896]
- Updated dependencies [d646386]
- Updated dependencies [0605047]
- Updated dependencies [bbdd92e]
- Updated dependencies [4317a6d]
- Updated dependencies [1f3b1e1]
- Updated dependencies [3109495]
- Updated dependencies [349b9f0]
  - @backcast/db@0.11.0
  - @backcast/ai@0.11.0
  - @backcast/core@0.11.0
  - @backcast/ui@0.11.0
  - @backcast/connector-csv@0.11.0
  - @backcast/connector-choozle@0.11.0
  - @backcast/semantic@0.11.0
  - @backcast/goals@0.11.0
  - @backcast/auth@0.11.0
  - @backcast/plugin-api@0.11.0
  - @backcast/connector-klaviyo@0.11.0
  - @backcast/connector-linkedin-ads@0.11.0
  - @backcast/reporting@0.11.0
  - @backcast/connector-shopify@0.11.0
  - @backcast/demo@0.11.0
  - @backcast/connector-sheets@0.11.0
  - @backcast/connector-ga4@0.11.0
  - @backcast/connector-gsc@0.11.0
  - @backcast/connector-merchant-center@0.11.0
  - @backcast/plugins@0.11.0
  - @backcast/connectors-sdk@0.11.0
  - @backcast/connector-google-ads@0.11.0
  - @backcast/connector-meta-ads@0.11.0
  - @backcast/connector-tiktok-ads@0.11.0

## 0.10.0

### Minor Changes

- 0fb38fc: An MCP server at `/mcp` (ADR 0021). Claude and other MCP clients can read a workspace's brands, metric catalog, custom metrics, custom dimensions, metrics (the same answers as `POST /v1/query`), target pacing, engagements, efforts and sync status, using an existing API key as a Bearer token. Keys keep their scope: a key for one brand reads only that brand, and internal targets reach only keys made to see them. Every tool only reads, keeps working in a read-only workspace, and marks the text in its results as data. The tools' inputs and outputs are Zod schemas in `@backcast/core`. See "Connect Claude and other MCP clients" in the docs.
- 95b4a4f: A Google Merchant Center connector (ADR 0022). It reads free listing and Shopping performance from the Merchant API, by day, marketing method and customer country, and per product with each product's catalogue attributes. New catalog metrics read free listings only, so they never double Google Ads' Shopping clicks: `listing_impressions`, `listing_clicks`, `listing_conversions`, `listing_conversion_value`, `listing_ctr` and `listing_conversion_rate`. Connect it by signing in through a Google client, or by pasting one. An advanced account lists its sub-accounts in its place. When the Google client's Cloud project isn't registered with the Merchant API yet, Backcast says so instead of asking you to sign in again. Migration 0041 adds `wh.merchant_products`, `wh.merchant_performance_daily` and `wh.merchant_product_daily`. See "Google Merchant Center" in the connector docs.
- 5d22ed7: Show a saved report, behind `BACKCAST_REPORT_BUILDER=on` (ADR 0019). A brand gains a **Reports** tab
  listing its saved reports. A report shows its tabs of key numbers, charts, tables, targets and text,
  and its controls: interactive ones as pickers applied together and kept in the link, locked ones
  as plain statements a link can't change. Targets are shared only unless the view includes internal
  ones. `LineChart` takes a `kind`: `area` (as before), `line` or `bar`.
- 5d6f9b8: Share links, groundwork: a `share_links` table (migration 0036) and the logic to make, copy, list, revoke and open a read-only link to a brand's monthly report or Overview. Links show shared targets only; a reader may change only the view's interactive controls (dates and comparison for these views). Nothing in the app makes or opens one yet.
- 24ac8c3: Share links now open a page, in preview behind `BACKCAST_SHARE_LINKS=on`. The page shows a brand's report or Overview, read-only, to anyone with the link, with no account needed.

  - It shows shared targets only, with **Powered by Backcast**.
  - The reader can change only the month on a report, or the dates and comparison on the Overview.
  - It prints in the light theme, and it's never cached or indexed.
  - A revoked, expired or mistyped link gets one "doesn't work" page.
  - Each address can open 60 shared pages a minute.

- 2f66791: Share links, the team's side (in preview, behind `BACKCAST_SHARE_LINKS=on`): **Share** on a brand's
  Report and Overview makes a read-only link, and a new **Sharing** tab lists a brand's links to copy
  again or revoke. Owners and admins manage every link; members manage their own.
- c15f87f: Add the TikTok Ads connector: daily campaign spend, impressions, clicks and conversions per
  advertiser, loaded into the same ad tables as Google Ads and Meta. Workspaces can add TikTok apps
  under Apps and connect advertisers by signing in with TikTok or pasting a token, then pick them
  from the account picker. Every TikTok campaign becomes an effort after its sync, and TikTok's
  website purchases can be chosen as the brand's purchases.
- 9d70388: Self-hosters get an upgrade guide: the versioning policy, a backup and a pinned image tag before
  each upgrade, step-by-step upgrades for Docker Compose, the all-in-one image and managed Postgres,
  skipping versions, checking the result and going back. A new Upgrade notes page lists what each
  version from 0.5.0 asks of an install. `/api/health` now also returns the running `version`, and
  the image answers `backcast --version`.

### Patch Changes

- a466234: A connection with no login at all, like the demo workspace's, no longer says "Needs a login" on the Connections and Health pages, or shows under Health's "Needs a login" filter. Once it has data it says "Loaded", with a note that it doesn't sync, and MCP's `sync_status` reports its state as `loaded`. The banner and alert emails already never counted it as down, so now every screen agrees. A connection whose logins need signing in again still says "Needs a login".
- 840e2ac: The quick start offers "Open the demo workspace" again. Its script gave `BACKCAST_DEMO=on` to the worker but not to the web app, so the demo loaded but nobody could open it. Both processes get it now. Pull the new quick start image and recreate the container with the same volume (`docker rm -f` it, then `docker run` again with the same `-v`): the demo already loaded stays, and nothing else changes. Docker Compose installs were never affected, since both services read `BACKCAST_DEMO` from the same `.env`.
- 6cc9317: Signing in with Shopify works again for apps created on or after 1 December 2026. Backcast now asks
  for Shopify's expiring offline tokens (`expiring=1`), keeps the refresh token and both expiry
  times sealed with the login, and refreshes the hourly access token before it lapses, saving each
  rotated refresh token under the login's lock. The refresh uses the secret of the workspace's
  Shopify app, which is never copied into the login, so rotating it under Apps reaches every store.
  A refresh token Shopify refuses, or one unused for 90 days, marks the login "Needs a login".
  Signing in to a store again moves an older login onto an expiring token and keeps its
  connections, and Shopify's shop/redact still erases logins whose grant the uninstall revoked.

  Upgrade: Shopify stops accepting tokens that never expire from public apps on 1 April 2027. If
  your workspace connected stores by signing in through a public Shopify app before this release,
  sign in to each store again before then (Add a connection, Shopify); the login keeps its
  connections. Logins through custom apps, and tokens pasted from a store's own app, keep working.

- a5deccd: Connecting Shopify by pasting now takes a Dev Dashboard app's client ID and secret, since stores
  can no longer create custom apps in their admin (from 1 January 2026). Backcast runs Shopify's
  client credentials grant for a 24-hour token and gets a new one each day, keeping the secret
  sealed with the login. Shopify allows this only for an app and store in the same Shopify
  organization; for anything else, the form says to sign in with Shopify. A token from a custom app
  made in the store's admin before 2026 still works, under **I have a token from an older custom
  app**. A shop domain that isn't one is named before Shopify is asked.

  Upgrade: none

- d9f10c3: The sidebar's background and border now run the full height of every page. They used to stop one screen down: in full-page screenshots of long pages, and below a menu taller than the screen, whose foot couldn't be reached. The menu still stays in view as the page scrolls, and scrolls on its own when it's taller than the screen. The phone menu's panel keeps its background however long its menu is.
- Updated dependencies [fd0182b]
- Updated dependencies [0fb38fc]
- Updated dependencies [95b4a4f]
- Updated dependencies [a466234]
- Updated dependencies [eb9a340]
- Updated dependencies [24ac8c3]
- Updated dependencies [2991a2e]
- Updated dependencies [5d22ed7]
- Updated dependencies [5d6f9b8]
- Updated dependencies [6cc9317]
- Updated dependencies [a5deccd]
- Updated dependencies [c15f87f]
  - @backcast/goals@0.10.0
  - @backcast/core@0.10.0
  - @backcast/semantic@0.10.0
  - @backcast/connector-merchant-center@0.10.0
  - @backcast/db@0.10.0
  - @backcast/reporting@0.10.0
  - @backcast/ui@0.10.0
  - @backcast/connector-shopify@0.10.0
  - @backcast/connector-tiktok-ads@0.10.0
  - @backcast/demo@0.10.0
  - @backcast/auth@0.10.0
  - @backcast/plugin-api@0.10.0
  - @backcast/connector-ga4@0.10.0
  - @backcast/connector-gsc@0.10.0
  - @backcast/connector-klaviyo@0.10.0
  - @backcast/plugins@0.10.0
  - @backcast/connectors-sdk@0.10.0
  - @backcast/connector-csv@0.10.0
  - @backcast/connector-google-ads@0.10.0
  - @backcast/connector-meta-ads@0.10.0
  - @backcast/connector-sheets@0.10.0

## 0.9.0

### Minor Changes

- 3885862: Show which sheets and CSV files feed each custom metric, and warn when one is summed across more than one. A sheet or CSV connection's card lists the custom metrics it **Feeds** and which other connections each is summed with. The query API adds `meta.custom_metrics` (each custom metric asked for, with the connections in reports that feed it) and a `custom_metric_mixed_sources` warning when a custom metric adds up rows from more than one connection, since custom metrics have no unit yet and the sheets' currencies or units may differ.
- aa69722: Two optional host services: `brandAllowance`, asked under a lock on the workspace before a brand is added, whose refusal shows its reason and link on the form; and `workspaceLinks`, which adds a host's links to the workspace's menu by role. A self-hosted install with no plugins works as before.
- dd72675: An optional `workspaceAccess` host service lets a hosted deployment make a workspace read only. Its pages and the read API keep working, changes are refused with the host's message, a banner shows it, and scheduled syncs pause. Members can still leave. `GET /api/auth/get-session` is now a documented contract for a host's own pages. A self-hosted install with no plugins works as before.

### Patch Changes

- cd8a7a8: CSV links are checked against the address each connection actually goes to, in the connect wizard and on every scheduled sync, on the first request and every redirect. A name that resolves to a private, loopback, link-local or other non-public address, including IPv6 forms that carry one, is refused before anything is sent, and a name that changes address after the check can't reach anything else. Self-hosters can set `BACKCAST_CSV_ALLOW_PRIVATE=on` to read files from their own network.
- 43c5eef: With workspace subdomains on, a new workspace can't take an address that mail, DNS or browsers look up on their own (`www`, `mail`, `smtp`, `imap`, `pop`, `mx`, `ns1`, `ns2`, `autodiscover`, `autoconfig`, `localhost`, `wpad`). The workspace subdomains guide now says to use a domain set aside for workspaces, since the session cookie reaches every host under it. The migration runner's exports and numbering are documented as stable for a host workspace's own migrations.
- Updated dependencies [cd8a7a8]
- Updated dependencies [3885862]
- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/connector-csv@0.9.0
  - @backcast/core@0.9.0
  - @backcast/semantic@0.9.0
  - @backcast/plugin-api@0.9.0
  - @backcast/db@0.9.0
  - @backcast/connector-sheets@0.9.0
  - @backcast/plugins@0.9.0
  - @backcast/auth@0.9.0
  - @backcast/demo@0.9.0
  - @backcast/goals@0.9.0
  - @backcast/connector-ga4@0.9.0
  - @backcast/connector-gsc@0.9.0
  - @backcast/connector-klaviyo@0.9.0
  - @backcast/connectors-sdk@0.9.0
  - @backcast/connector-google-ads@0.9.0
  - @backcast/connector-meta-ads@0.9.0
  - @backcast/connector-shopify@0.9.0
  - @backcast/ui@0.9.0

## 0.8.0

### Minor Changes

- 85964db: Connect a CSV file by its link, public or behind an Authorization header, through the same wizard as Google Sheets: read its columns, map them, and its number columns load into the warehouse as custom metrics.
- 23d77e4: Optional email verification for password sign-up. Set `BACKCAST_EMAIL_VERIFICATION=on`, with email set up, and a password sign-up gets a confirmation link by email and can't sign in until it follows it; signing in before then sends a new link. Google and Microsoft sign-in never join an account whose address isn't confirmed. Off by default: without the setting, sign-up works as before. `createAuth` in `@backcast/auth` takes an `emailVerification` option with the sender.
- 87cdc40: A host deployment that builds the core inside its own workspace can set `BACKCAST_TRACING_ROOT` at build time, so the web app's standalone server traces its files from the host's root and includes the host's installed packages and plugins. A relative value resolves against the web app's folder. Without it, the build is unchanged.
- f465b38: With workspace subdomains on, invitation and connection-alert emails link to the workspace's own host, and a workspace can't take the shared host's label as its address. A new optional `slugPolicy` host service lets a host add its own rules for workspace addresses. Without the setting or a plugin nothing changes.
- 8dbbdf1: An optional mode serves each workspace on its own subdomain. Set `BACKCAST_WORKSPACE_DOMAIN` (with `BACKCAST_BASE_URL` directly under it), and `acme.<domain>` serves the workspace `acme` at `/`, while the shared host keeps sign-in, invitations, the workspace list, the APIs, OAuth callbacks and webhooks. `/w/<slug>` addresses move to the workspace's host. Without the setting nothing changes.
- 3203efd: With workspace subdomains on, one sign-in on the shared host covers every workspace's host: the session cookie is shared across the domain, signing in from a workspace's page returns there, and signing out anywhere signs out everywhere. Membership is still checked on every request. Without the setting nothing changes.

### Patch Changes

- Updated dependencies [85964db]
- Updated dependencies [23d77e4]
- Updated dependencies [f465b38]
- Updated dependencies [3203efd]
  - @backcast/connector-csv@0.8.0
  - @backcast/auth@0.8.0
  - @backcast/plugin-api@0.8.0
  - @backcast/core@0.8.0
  - @backcast/connector-sheets@0.8.0
  - @backcast/connector-ga4@0.8.0
  - @backcast/connector-gsc@0.8.0
  - @backcast/connector-klaviyo@0.8.0
  - @backcast/demo@0.8.0
  - @backcast/semantic@0.8.0
  - @backcast/plugins@0.8.0
  - @backcast/db@0.8.0
  - @backcast/goals@0.8.0
  - @backcast/connectors-sdk@0.8.0
  - @backcast/connector-google-ads@0.8.0
  - @backcast/connector-meta-ads@0.8.0
  - @backcast/connector-shopify@0.8.0
  - @backcast/ui@0.8.0

## 0.7.0

### Minor Changes

- ab2e475: Backfill a range of days: owners and admins pick up to twelve months, through yesterday, on a connection or from Health, and the worker reads it again a month at a time on the connection's sync queue.
- c074482: A connected sheet's number columns load into the warehouse as custom metrics (`custom.<header>`), which the query API reads (ADR 0015, migration 0032).
- b087552: Adding a connection offers the workspace's saved logins for that platform first, under **Use a saved login**, so connecting another brand's account doesn't mean signing in or pasting credentials again. `listLogins` in `@backcast/db` lists a workspace's logins for one provider, without their credentials.

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0
  - @backcast/semantic@0.7.0
  - @backcast/core@0.7.0
  - @backcast/auth@0.7.0
  - @backcast/demo@0.7.0
  - @backcast/goals@0.7.0
  - @backcast/plugin-api@0.7.0
  - @backcast/connector-ga4@0.7.0
  - @backcast/connector-gsc@0.7.0
  - @backcast/connector-klaviyo@0.7.0
  - @backcast/plugins@0.7.0
  - @backcast/connectors-sdk@0.7.0
  - @backcast/connector-csv@0.7.0
  - @backcast/connector-google-ads@0.7.0
  - @backcast/connector-meta-ads@0.7.0
  - @backcast/connector-sheets@0.7.0
  - @backcast/connector-shopify@0.7.0
  - @backcast/ui@0.7.0

## 0.6.0

### Minor Changes

- 239dd18: The account picker connects several accounts at once: tick every account that belongs to the brand, and each becomes its own connection. Long lists have a search box. An account the platform doesn't list can be connected by typing its ID (Google Ads, Google Analytics 4, Search Console and Meta Ads), checked with the platform before anything is saved. When a login lists no accounts, the page says why that usually happens on that platform, and a Google or Meta login whose list the platform refuses is still saved so its accounts can be typed.
- 6338633: **Make a key** on the API keys page now opens a dialog. The new key shows once in that dialog, with **Copy key** and **Done**, and is marked **New** in the list. Notices are now spruce-tinted in both themes instead of blue, so they sit on the green palette in dark mode.
- 3ef0344: The Apps page shows one card per platform (Google Ads, Meta, Shopify) with its apps as rows. Adding, editing and removing an app happen in a dialog. Editing renames an app, or replaces its secret after it was rotated on the platform; the client ID stays, since a different one is a different app. `@backcast/db` adds `updatePlatformApp`.
- 7db4851: Backcast now tells you when a connection goes down. When a login needs someone to sign in again, or a stream fails two syncs in a row, the brand's Overview and Connections pages show a banner naming it, and the workspace's owners and admins get one email; they get one more when it's syncing again. Each owner and admin can turn the emails off for themselves under **Notifications**. Without email set up, the worker logs each alert instead.
- 17da177: Each brand has a **Conversions** tab: for a month, every Google Ads and Meta conversion action with its category, count, share and value, a check that Google's actions add up to its own conversions total, and Meta's overlapping types listed apart so nothing is counted twice.
- 0b7f4bf: `POST /v1/query` takes `group_by` and `filter` to split or filter by one of the brand's custom fields (ADR 0014). Grouped rows carry `dimensions`. Spend, impressions, clicks and the rates built from them split by campaign, with each rate a ratio of sums within its group; any other metric answers null with a `not_by_dimension` warning. With `compare`, both sides list the same groups in the same order.
- 83cde6c: Fields can be copied from another brand, keeping or replacing fields with the same key, and a brand's field can become the workspace's for every brand with **Use for every brand**.
- 44f21fb: Lead events move to the brand's Fields page. The GA4 key-event checkboxes stay, and names it hasn't reported yet are added one at a time as chips, each checked as it's added. Settings links there.
- 15213da: Each brand has a **Fields** tab: your own ways to group campaigns, such as channel or funnel stage, built from rules over campaign names, types, platforms and accounts. Every field shows what it resolves to over the last 30 days, with the spend no rule caught and examples of those campaigns. Owners and admins add and edit fields in a dialog whose preview updates as they type, with plain-language tests ("contains", "starts with", "has at least N parts") and a pattern test for regular expressions that explains a broken pattern before it can be saved. Fields can be turned off, removed, or reset to the workspace's.
- 409ee1d: Google OAuth clients are workspace apps now, like Meta and Shopify apps: add any number under **Apps**, and connect Google Ads, GA4 and Search Console through any of them. The server's own Google client (`BACKCAST_GOOGLE_CLIENT_ID`) is still used for signing in to Backcast and is offered for connecting after the workspace's own clients, so nothing changes for installs that set it. Migration `0025_google_clients` allows the new kind.

  Google Ads no longer asks for a developer token. Google retired them on September 9, 2026: API access belongs to the OAuth client's Cloud project, and the API ignores the header. The connector sends a token only for older logins that have one, the paste form drops the field, and the Apps page no longer offers developer tokens (any already added stay stored, unused).

- 4927ea3: Plugins can now register with the core. `@backcast/plugin-api` exports `definePlugin` and the first host services, both optional: a master keyring in place of `BACKCAST_MASTER_KEY`, and a sign-up policy in place of "first person, then invited". The web app and the worker read their plugins from the new `@backcast/plugins` package, which is empty in the core, and refuse to start if two plugins set the same service. A self-hosted install has no plugins and behaves as before.
- 7e6e3e7: Owners and admins choose which conversion actions count as a brand's purchases, on its **Conversions** tab. Attributed orders, revenue, ROAS and cost per order then count only those actions everywhere they're read: reports, targets and the API. The page warns when the choice would count the same purchases twice, for example Meta's pixel purchases beside its deduplicated total, a custom conversion beside the event it's built on, or two Google Ads purchase actions on one account. A query that adds up attributed purchases from more than one ad platform carries a new `attribution_overlap` warning.
- 6a350a1: Removing a connection is now quick, however much data it synced. The connection leaves the page, every report and every sync at once, with its efforts settled and its logins deleted as before; the worker deletes its data in the background, a month at a time, and retries until it's done. Connecting the same account again waits until that has finished.
- 0688124: Owners and admins can remove a connection from a brand's **Connections** page. After a confirmation, it deletes the connection, all the data it synced and its sync history, and the efforts found only in that account that are still as discovery left them. By default it also deletes the logins no other connection uses, with their saved credentials; untick the box to keep them. To stop syncing but keep the data, turn off **Load new data** instead.
- 4977316: Connect a Google Sheets tab from **Add a connection**: sign in with Google (`spreadsheets.readonly`)
  or paste a login, paste the sheet's link, pick the tab, and choose what each column holds (date,
  text, number or skip) with sample values from each column. The mapping is checked as it's made and
  again against the sheet before saving. The worker syncs sheets into raw; reports don't read them yet.
- 08ed111: Confirmations are now a toast at the foot of the screen instead of a message left inside the form: saving a brand's name or its lead events, adding, changing or sharing a target, editing an engagement or an effort, changing efforts in bulk, and adding, editing or removing an app. A form inside a disclosure closes once it's saved. **Invite someone** on the Members page opens a dialog, which shows the new invitation link once; the invitation is then marked **New** under **Waiting to join**.
- 1cc8b53: A new **Health** page in the workspace's menu lists every connection across all brands, with its state, when it last synced, the day it's complete through and why its last sync failed. Filter it to **Failing** or **Needs a login**; owners and admins can **Sync now** and pause or resume loading from it, and anyone can open the connection on its brand's page. The brand's **Connections** page shows the last error too. Backcast stores only the kind of failure (migration 0031), never the platform's message, which can quote account data.

### Patch Changes

- 3d3d8c1: The SMTP sender and its settings move to `@backcast/core/email`, so the worker can send email too. Invitations work as before.
- Updated dependencies [6338633]
- Updated dependencies [3ef0344]
- Updated dependencies [7db4851]
- Updated dependencies [17da177]
- Updated dependencies [0b7f4bf]
- Updated dependencies [ab222c2]
- Updated dependencies [15213da]
- Updated dependencies [409ee1d]
- Updated dependencies [4927ea3]
- Updated dependencies [7e6e3e7]
- Updated dependencies [6a350a1]
- Updated dependencies [0688124]
- Updated dependencies [3d3d8c1]
- Updated dependencies [4977316]
- Updated dependencies [08ed111]
- Updated dependencies [1cc8b53]
  - @backcast/ui@0.6.0
  - @backcast/db@0.6.0
  - @backcast/core@0.6.0
  - @backcast/semantic@0.6.0
  - @backcast/demo@0.6.0
  - @backcast/connector-google-ads@0.6.0
  - @backcast/plugin-api@0.6.0
  - @backcast/plugins@0.6.0
  - @backcast/goals@0.6.0
  - @backcast/connector-sheets@0.6.0
  - @backcast/auth@0.6.0
  - @backcast/connector-ga4@0.6.0
  - @backcast/connector-gsc@0.6.0
  - @backcast/connector-klaviyo@0.6.0
  - @backcast/connectors-sdk@0.6.0
  - @backcast/connector-csv@0.6.0
  - @backcast/connector-meta-ads@0.6.0
  - @backcast/connector-shopify@0.6.0

## 0.5.0

### Minor Changes

- 25934c4: Shopify shop/redact requests can no longer be lost to a restart. The webhook saves the request before it answers Shopify (and answers with an error, so Shopify retries, if it can't), and the worker carries it out as a `shopify.redact` job, retried with backoff. When Shopify can't say whether a token is revoked (an outage), the job tries again for up to a day before leaving that login for review. A `shopify.redact_sweep` job every 15 minutes sends any request not yet done again, however old, and logs at error level those still not done after a day. Each request records whether everything was erased or something was kept for a person to review.

  Migration `0023_shopify_redactions` adds `shopify_redactions`, with row level security. `@backcast/db` adds `recordShopRedaction`, `shopRedaction`, `finishShopRedaction`, `createShopRedactQueue`, `sendShopRedaction` and `SystemDatabase.pendingShopRedactions`. The sweep needs `DATABASE_SYSTEM_URL` on the worker; the job itself runs without it.

- 217cfd1: Backcast can send email, through any SMTP service (Mailgun, Amazon SES, Postmark, SendGrid, Resend, Microsoft 365 or your own server). Set `BACKCAST_SMTP_URL` (such as `smtp://user:password@smtp.example.com:587`) and `BACKCAST_EMAIL_FROM`. With it, **Send invitation** emails the invited person their link; the link is still shown once in case the email doesn't arrive. Without it, invitations work as before, with a link to send yourself.

  An `smtp://` connection must upgrade with STARTTLS before logging in (except to a server on the same machine). Each workspace can email up to 20 invitations an hour, each person 30 across workspaces, and the install 100 (`BACKCAST_INVITE_EMAILS_PER_HOUR`); past that, invitations still work with a link to send yourself. `@backcast/db` adds `invitationsSince` and `SystemDatabase.invitationsSince`.

  Migration `0021_invitation_emails` adds `invitations.emailed_at` and `emailed_by` (no foreign key, so leaving a workspace keeps someone's count): the caps count invitations actually emailed, so link-only invitations and failed sends use none of them. `@backcast/db` adds `setInvitationEmailed`.

- e37e448: Invite your team. Each workspace has a Members page. Owners and admins invite someone by email as a member or admin and get a link to send them, shown once, working for 7 days, once, and only for that address. The invitation page lets them create an account, or sign in, and join. Owners change roles; owners remove anyone, admins remove members, and anyone can leave, but a workspace always keeps an owner. Sign-up is open to the first account and to addresses with an open invitation. Migration 0020 adds `invitations` (only a hash of each token is stored) and lets members of a workspace see each other's name and email there. `@backcast/db` adds `listMembers`, `setMemberRole`, `removeMember`, `createInvitation`, `listInvitations` and `revokeInvitation`, and the system database's `invitationByToken` and `acceptInvitation`. The UI kit gains a `members` icon.
- 230d67f: Each brand has a Report tab: its report for a complete month, ready to print or save as a PDF. Results show the brand type's headline metrics against the month before and the same month a year before, in words. Targets show every engagement that ran that month, each target judged on that month. A chart shows the first metric by day. Reports show shared targets only unless "Include internal targets" is ticked, and the month and that choice live in the link. Printing leaves out the app's menu, tabs and buttons.
- e4d8bac: Shopify's three privacy webhooks, at `/api/shopify/webhooks`. Each is checked against the Shopify app's secret. `customers/data_request` and `customers/redact` are acknowledged: Backcast never loads a Shopify customer's details, so there's nothing to return or erase. `shop/redact`, which Shopify sends 48 hours after a store uninstalls the app, answers at once, then in every workspace deletes the Shopify logins that store granted this app before uninstalling, and the connections they serve, with all the data loaded from them. A connection made by pasting the store's own custom-app token stays: signing in now records the app's client id with the login, and a pasted token is marked as pasted. Logins it can't judge (granted to a different app, made after the uninstall, or with a token Shopify doesn't plainly refuse) are kept and logged for a person to check. Every request is logged on arrival, and an erasure that skips anything logs an error asking for a check by hand. `@backcast/db` adds `shopifyLoginsFor`, `judgeShopifyLogins`, `eraseShopifyLogins`, `SHOP_DOMAIN`, `PASTED_SHOPIFY_APP`, `credentialsContext` and the system database's `workspaceIds`.
- 3d8ca5c: Your team can sign in with Google or Microsoft. Set `BACKCAST_GOOGLE_SIGN_IN=on` with `BACKCAST_GOOGLE_CLIENT_ID` and `_SECRET` (the same Google client that connects accounts) or `BACKCAST_MICROSOFT_CLIENT_ID` and `_SECRET` (an Entra app registration; `BACKCAST_MICROSOFT_TENANT_ID` limits it to one tenant, default `common`), and register `<base URL>/api/auth/callback/<google|microsoft>`. The sign-in page, and an invitation opened signed out, then offer **Continue with Google** and **Continue with Microsoft**. Who gets in doesn't change: the first account is made with a password, and after it people join by invitation. A provider can make a new account only for an invited address it vouches for; an account made with a password keeps signing in with its password. Google always vouches for the address; Microsoft does when its `xms_edov` claim says the address's domain is verified (add the `email` and `xms_edov` optional claims). Sign-in asks only for name and email, the access token is stored encrypted and the ID token not at all. `@backcast/auth` adds `socialProviders` and `allowSocialSignUp` to `createAuth`, and exports `microsoftEmailVerified` and `socialSignUpAllowed`.
- aa1bdc0: Each workspace adds its own platform apps under **Apps** in the menu: Shopify apps, Meta apps and Google Ads developer tokens, any number of each. One app can serve every brand, or each brand can have its own; when a platform has more than one, **Add a connection** asks which to sign in through. Google Ads signs in with the server's Google client under the developer token picked, so an agency whose brands sit under several manager accounts adds a token for each. Secrets are sealed with the workspace's key and never shown again.

  **Breaking for self-hosters:** `BACKCAST_META_APP_ID`, `BACKCAST_META_APP_SECRET`, `BACKCAST_SHOPIFY_CLIENT_ID`, `BACKCAST_SHOPIFY_CLIENT_SECRET` and `BACKCAST_GOOGLE_ADS_DEVELOPER_TOKEN` are no longer read. Add them under **Apps** instead. Logins already made keep working. Each Shopify app's privacy webhooks now go to the address its card shows, `/api/shopify/webhooks/<workspace>/<app>`; `/api/shopify/webhooks` is gone, so update the app's compliance webhooks URL. Only the Google OAuth client stays in the environment. Add each Shopify app to one workspace only: its privacy webhooks now erase only in the workspace whose address Shopify calls. On an install where the old environment app served several workspaces, logins made through it in the other workspaces are no longer erased automatically when a store uninstalls; reconnect those stores through the workspace's own app, or remove them under **Connections** when asked.

  Migration `0022_platform_apps` adds `platform_apps`, with row level security. `@backcast/db` adds `addPlatformApp`, `listPlatformApps`, `openPlatformApp` and `removePlatformApp`.

### Patch Changes

- Updated dependencies [25934c4]
- Updated dependencies [217cfd1]
- Updated dependencies [e37e448]
- Updated dependencies [e4d8bac]
- Updated dependencies [3d8ca5c]
- Updated dependencies [aa1bdc0]
  - @backcast/db@0.5.0
  - @backcast/auth@0.5.0
  - @backcast/ui@0.5.0
  - @backcast/demo@0.5.0
  - @backcast/goals@0.5.0
  - @backcast/semantic@0.5.0
  - @backcast/connector-ga4@0.5.0
  - @backcast/connector-gsc@0.5.0
  - @backcast/connector-klaviyo@0.5.0
  - @backcast/connectors-sdk@0.5.0
  - @backcast/connector-google-ads@0.5.0
  - @backcast/connector-meta-ads@0.5.0
  - @backcast/connector-shopify@0.5.0
  - @backcast/core@0.5.0

## 0.4.0

### Minor Changes

- bd9baba: Add an API keys page to workspace settings, at `/w/<slug>/settings/api-keys` and in the workspace's menu. Owners and admins make keys for every brand or one brand, choose whether a workspace-wide key also sees internal targets (with a warning that such a key must never feed anything people outside the team see), copy the new key from the one place it's ever shown, and revoke keys after confirming. Members see the list read-only. The menu now lights only its most specific item for the current page. The "Query the API" guide says where to make a key.
- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- 0b19917: Brand settings no longer assume a brand has both online sales and leads. A store shows an Online sales section and an "Add leads" button; a lead generation business shows Leads and an "Add online sales" button. Either half can be removed while the other remains. Removing leads keeps the chosen key events, so adding leads back restores them. The kind of business is still chosen when a brand is added.
- cca33f5: Each brand is an online store, a lead generation business, or both, chosen when it's added and changeable on its new Settings page. The Overview starts from the tiles that fit: revenue and orders for a store, leads and cost per lead for lead generation, and both for both. Migration 0018 adds `brands.business_type`; existing brands stay online stores.
- bd9baba: Sign in with Google, Meta or Shopify to connect an account, when the operator has set the platform's app: `BACKCAST_GOOGLE_CLIENT_ID` and `BACKCAST_GOOGLE_CLIENT_SECRET` (plus `BACKCAST_GOOGLE_ADS_DEVELOPER_TOKEN` for Google Ads), `BACKCAST_META_APP_ID` and `BACKCAST_META_APP_SECRET`, `BACKCAST_SHOPIFY_CLIENT_ID` and `BACKCAST_SHOPIFY_CLIENT_SECRET`. The authorization code flow asks for the narrowest scopes each platform offers (read-only, except Google Ads, which has none), with a signed, single-use `state` bound to the session, workspace and brand. The credentials it returns are checked and saved like pasted ones.
- bd9baba: Add a connection from the app by pasting credentials, for Shopify, Google Ads, Meta Ads, GA4, Search Console and Klaviyo. Owners and admins pick the platform from a brand's Connections page, paste what it asks for, then pick the account; the server checks both with the platform before saving anything. Pasted secrets are never shown again, not even after a mistake.
- bd9baba: Add a brand's Connections page, linked from its Overview: each connection's platform, account, time zone and currency, how each stream is syncing, and whether a login can reach it. Owners and admins can turn loading (`enabled`) and reporting (`in_reports`) on and off; members see the settings. `listBrandConnections` and `setConnectionSwitches` in `@backcast/db` read and change them inside the workspace.
- 31fe64a: Create workspaces and add brands from the app. "Create a workspace" (name and address) makes the creator its owner; "Add a brand" (name, reporting time zone from the IANA list, reporting currency as ISO 4217) is for owners and admins. `@backcast/db` adds `createWorkspace`, which inserts the workspace and its owner's membership in one transaction and throws `SlugTakenError` for an address in use, and `createBrand`, which runs inside the workspace's transaction under RLS.
- bd9baba: On a brand's Efforts page, owners and admins can tick efforts to assign them to an engagement (or none), archive or restore them, and rename an effort or set its dates. Members see the list only. The server checks the role on every change.
- bd9baba: Add a brand's Efforts page: every campaign, email and flow Backcast turned into an effort, opening on the ones not in an engagement yet, with filters for engagement, channel, status and dates. A brand's pages now share tabs (Overview, Efforts, Connections). The docs gain How-to > Organise efforts.
- e40c43c: Each brand has an Engagements tab: the engagements with their dates and effort counts, and a page for each showing its efforts. Owners and admins add engagements, rename them, set their dates, and archive or restore them.
- 16394ba: Each brand chooses which Google Analytics key events count as its leads, on its Settings page: tick the ones its GA4 reported in the last 90 days, or type names it hasn't reported yet. Leads, and cost per lead, are then the sum of those key events everywhere (ADR 0013, amending 0009). With none chosen, leads still has no source and says so. Migration 0019 adds `brands.lead_events`; `listKeyEvents` lists the key events a brand's GA4 reported.
- bd9baba: Query logs (ADR 0004): each query made with a valid API key records its key, brand, metric keys, optional fields set, granularity, days, status, error code, row count and duration in `query_logs`, never the values asked for or answered. A daily worker job deletes rows older than 30 days. A log write that fails is reported and never changes the answer.
- bd9baba: `POST /v1/query` takes `targets: true` and returns the targets set for the asked metrics on the brand's engagements and efforts that run during the asked days, with every value in force then. What an API key may see is fixed when it's made: shared targets only by default, so its answers never carry internal ones; a key made for internal use also gets internal targets (ADR 0011).
- bd9baba: Add **Sync now** to each connection on a brand's Connections page, for owners and admins. It queues the same job the dispatcher does, through the new `queueSync` in `@backcast/db` (which the dispatcher now uses too), so a connection is never queued twice or synced twice at once. `createSyncQueue` holds the sync queue's options in one place for the worker and the web app, and `listBrandConnections` now counts `logins.ready`: working logins not backing off.
- 0fdee50: Targets on an engagement show how they're doing: On track or Off track while the period runs, Met or Missed once it's over, with the value so far against the target and, for metrics that add up over days, where pace would put it. Budgets to stay below are paced too. Each period is judged on the value in force on its last day, from finished, synced days only, read through the semantic layer. `@backcast/goals` adds the pure rules (`targetSpan`, `measuredSpan`, `valueForSpan`, `assessTarget`). Targets on efforts, and engagement targets that count only its efforts, say their progress isn't measured yet.
- 25a3e0f: An engagement's page lists its targets, each with the value in force today, its history, and an Internal badge until it's shared. Owners and admins add targets from the metric catalog, change a value from a day on, share a target after confirming, and delete targets.

### Patch Changes

- d07975f: Bring in the Confluence mark from backcasthq.com. `@backcast/ui` exports `Mark` and `Logo` (the mark beside the name) next to `Wordmark`. The app's sidebar, phone header and sign-in pages show the logo, the app and docs have a favicon and an Apple touch icon, and the docs nav shows the mark. Signed-out visitors get the icons too, so the sign-in tab isn't blank.
- bd9baba: Close Better Auth's HTTP routes that check a password: `POST /api/auth/sign-in/email`, `/sign-up/email`, `/verify-password` and `/change-password` now answer 404. With IP tracking off, its rate limiter couldn't tell callers apart, so they took unlimited guesses. The app's sign-in and sign-up forms, which have their own throttle, are now the only way in. `DISABLED_PATHS` lists the closed routes.
- bd9baba: The server side of connecting an account (ADR 0010). `lib/connect.ts` in the web app checks pasted credentials with the platform through the connector, saves them sealed as a login (reusing the login when the same one is added again), lists the accounts a login reaches, and connects the one picked after `describeAccount` and `check`. `@backcast/db` adds `Vault.fingerprint` (a keyed hash for logins that name no one), `saveConnection` and `getLogin`.
- 41f54b5: The connection picker lists platforms in alphabetical order.
- bd9baba: Metric direction is now `up`, `down` or `neutral` (it was `gte` or `lte`), and spend is neutral: whether more spend is good depends on the brand. Overview tiles show a neutral metric's change as "up" or "down", without calling it better or worse. The catalog's direction is a default; views, reports and targets will be able to choose their own.
- bd9baba: The sign-in note mentions Google Ads only on the Google Ads page.
- bd9baba: Run the browser checks in CI. `pnpm --filter @backcast/demo load` loads the demo workspace into a migrated database in the foreground, for CI and local e2e databases. The Playwright config keeps a trace and a screenshot of each failed test, and never reuses a stray server in CI.
- bd9baba: Fix the first-account race: two sign-ups at the same moment could both pass the "only the first person" check and both become owners of the install. Sign-ups now run one at a time under a Postgres advisory lock, held on one connection from before the check until the user is inserted, across every web process. `@backcast/db` adds `advisoryLock` and `SIGN_UP_LOCK_KEY`; `createAuth` returns `serializeSignUp`, and a sign-up outside it is refused.
- Updated dependencies [d07975f]
- Updated dependencies [31fe64a]
- Updated dependencies [cca33f5]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [25a3e0f]
- Updated dependencies [31fe64a]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [16394ba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [0fdee50]
- Updated dependencies [fdf23e6]
  - @backcast/ui@0.4.0
  - @backcast/core@0.4.0
  - @backcast/db@0.4.0
  - @backcast/goals@0.4.0
  - @backcast/semantic@0.4.0
  - @backcast/demo@0.4.0
  - @backcast/connectors-sdk@0.4.0
  - @backcast/connector-ga4@0.4.0
  - @backcast/connector-gsc@0.4.0
  - @backcast/auth@0.4.0
  - @backcast/connector-shopify@0.4.0
  - @backcast/connector-klaviyo@0.4.0
  - @backcast/connector-google-ads@0.4.0
  - @backcast/connector-meta-ads@0.4.0

## 0.3.0

### Minor Changes

- fa4a754: Generate the OpenAPI 3.1 document from the Zod schemas (`openApiDocument`, `pnpm openapi`), commit it as `docs/openapi.json`, and serve it at `GET /v1/openapi.json`. Request fields now carry descriptions.
- 61adaa6: Serve `POST /v1/query`, authenticated by an API key. A client-scoped key can only name its own client. Every error comes back as an `ApiError` (new in `@backcast/core`) with a stable code: 400, 401, 403, 404, 413, 415 or 500. `QueryError` now says when a client wasn't found. See `docs/api.md`.
- 344f7d9: Add the web UI foundation: Tailwind 4 with the Contour kit's tokens as CSS variables (light and dark), bundled Schibsted Grotesk, Inter and IBM Plex Mono, and the first shared components in `@backcast/ui` (`Button`, `Card`, `Badge`, `Icon`, `Wordmark`). The app gets its shell: a sidebar from 1024 px, and on phones a top bar with a menu that opens as a modal panel. A light and dark toggle remembers the choice and otherwise follows the system setting.
- b971654: Add the workspace and client lists. Home lists the workspaces you belong to and opens the only one directly; a workspace page lists its clients with their reporting currency and time zone. A workspace you don't belong to is a 404. With `BACKCAST_DEMO=on`, someone with no workspaces can open the demo workspace. `@backcast/db` adds `workspacesForUser`, `withMember` (runs inside a workspace only after checking membership in the same transaction), `listClients`, `getClient`, `workspaceExists` and `addMember`. `@backcast/demo` exports `DEMO_WORKSPACE` alone from `@backcast/demo/workspace`.
- e2c999f: Add the single-client Overview: KPI tiles for revenue, orders, average order value, sessions, spend, ROAS, cost per order and click-through rate over complete days, compared with the previous period or the same days last year, and a chart of the chosen metric with a table of the same numbers. It reads through the semantic layer in process, says which metrics have no source yet, and shows the currency, time zone and last complete day. `@backcast/ui` adds `LineChart` (ECharts, themed from CSS variables) and `formatValue`, `relativeChange` and `formatChange`.
- 11f5b5d: Add sign-in and sign-up pages (email and password, on Better Auth) and a session guard for the app. Signed-out visitors to any app page go to sign-in and come back to the page they asked for. The first account sets up the install; after that, sign-up explains that it's by invitation. The menu shows who is signed in and has a sign-out button. `createAuth` takes `plugins` (the web app passes Better Auth's `nextCookies` so server actions set the session cookie), and `@backcast/ui` gains `Input`, `Field` and `Alert`.

### Patch Changes

- Updated dependencies [d44e9bd]
- Updated dependencies [ec9611e]
- Updated dependencies [f87924a]
- Updated dependencies [61adaa6]
- Updated dependencies [da28ae6]
- Updated dependencies [d1b1129]
- Updated dependencies [4876984]
- Updated dependencies [fa4a754]
- Updated dependencies [e50eb96]
- Updated dependencies [61adaa6]
- Updated dependencies [f24f2d8]
- Updated dependencies [37f18af]
- Updated dependencies [fa78e63]
- Updated dependencies [e43460f]
- Updated dependencies [f6ce5f9]
- Updated dependencies [344f7d9]
- Updated dependencies [6910cac]
- Updated dependencies [b971654]
- Updated dependencies [e2c999f]
- Updated dependencies [11f5b5d]
  - @backcast/db@0.3.0
  - @backcast/core@0.3.0
  - @backcast/semantic@0.3.0
  - @backcast/ui@0.3.0
  - @backcast/demo@0.3.0
  - @backcast/auth@0.3.0

## 0.2.0

### Patch Changes

- @backcast/auth@0.2.0
  - @backcast/core@0.2.0

## 0.1.0

### Minor Changes

- c400222: Sign-in with email and password through Better Auth. The first person on an install can sign up; later people join by invitation. Self-hosters must set BACKCAST_AUTH_SECRET (see docker/.env.example).
- 966e7f8: Ship one Docker image that runs as web, worker or migrate, and a Docker Compose stack for self-hosting with Caddy, Postgres 16 and nightly backups.
- 95c8bdd: Optional server error reporting to your own Sentry or GlitchTip: set SENTRY_DSN. Events are scrubbed of credentials and personal data before they are sent. Off by default.
- 5e0ec6d: First versioned build: monorepo skeleton, CI and release tooling. Nothing runs yet beyond a placeholder page.

### Patch Changes

- Updated dependencies [c400222]
- Updated dependencies [0cdb166]
- Updated dependencies [95c8bdd]
- Updated dependencies [9dcf9b1]
  - @backcast/auth@0.1.0
  - @backcast/core@0.1.0
