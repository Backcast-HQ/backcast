# @backcast/web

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
