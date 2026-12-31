# @backcast/docs

## 0.24.0

### Patch Changes

- a4ceb80: **Sign in, and get back in**: a new page on forgotten passwords, using Google or Microsoft with an account
  you already have, and **Your account**. Self-hosting covers resetting a password with email and without,
  and why the first account needs an address that's yours. The all-in-one image has
  `backcast-quickstart reset-password <email>` (ADR 0065).
- 9834cbf: Someone whose organization's sign-in asks them to sign in to their own account first, and who forgot its
  password or never made it, can set a new one from that page and is brought back to their organization's
  sign-in after (ADR 0064, 0065). A new password also ends an identity provider's answer that hasn't been
  used yet.

## 0.23.0

### Patch Changes

- 1783de2: The outlines of fields and buttons are easier to see, in light and dark, and a few chart colors are
  slightly deeper.
- f5abc57: Code in the docs is readable in both themes, and a version under the roadmap's **On this page** jumps
  to it instead of leaving for GitHub.
- f336a9b: Adding a target, an engagement, a platform app and the like always says whether it worked, even when
  the form had closed or the page had refreshed before the answer came. When there's no answer at all,
  the form says so and keeps what you typed, instead of the page being replaced by an error.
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

- 0dcaaf1: Making an owner or admin a member now revokes the invitations they sent that haven't been accepted. Until now those stayed open, so an admin who had invited a second address of their own as an admin could use it to become one again.

  Security: an admin made a member could return as an admin through an invitation they had sent earlier. If you've changed someone's role to member, check **Waiting to join** on **Members** and revoke any invitation you don't recognize.

- e2dad9c: Plugins can email people outside a workspace: up to 20 addresses at a time, in a brand's logo and accent, with a sender's name, a reply address and one PDF. Every copy has its own unsubscribe link, sends are limited per address, workspace and install, and the core keeps no address.
- 98c3da3: Plugins can read a published report's values as plain data with `core.reports.run`: every page's modules with their titles, metrics, rows, comparisons and changes, as a share link's reader sees them.
- e375ad7: Plugins can ask for a written summary of a published report (`core.ai.summarize`), with the workspace's own model and limits. It's always a draft: every number is checked against a fresh run of the report, and those that don't trace come back named for whoever approves it. Run `backcast migrate` (0124). The worker calls the model too, so set `BACKCAST_AI_EGRESS_ALLOW` there as on the web app (Compose and the quick start already do); it won't start on an entry it can't read.
- 085fdbf: Plugins can list a workspace's published reports (`core.reports.published`) and make and revoke share links to them (`core.shareLinks`). A plugin's link shows on the report's page with the plugin's name, where owners and admins copy or revoke it like any other. Run `backcast migrate` (0120).
- f5abc57: Each version on the roadmap has a heading of its own, with a link to its release notes under it.
- e1843ed: A share link opened with `?print=1` is laid out for a renderer to print: every page in order, in light colors, with the brand's logo and no controls, and `data-ready="true"` on the page's body once every chart has drawn. It also loads at the web app's address inside your own network when the public address is https. A chart whose code can't load now says so instead of staying blank.
- 0105835: Only owners and admins share a note, or change or delete a shared one, as with shared targets and share links: a shared note shows to anyone the brand reports to. Members still write, change and delete internal notes. Notes members shared before this stay shared.
- cd3c8cb: A Google or Microsoft sign-in for an address that already has an account can be held, for fifteen
  minutes and in the one browser, until the person enters the account's password or shows the address is
  theirs (ADR 0065). Off until the page for it is there. Better Auth's own routes for linking and
  unlinking a provider, changing an address and resetting a password answer 404, and a sign-in that was
  under way when the way in it used was taken away gets no session.

  A Microsoft account whose address Microsoft doesn't vouch for no longer makes an account by itself,
  whatever a plugin's `auth.allowSocialSignUp` says: the rule is asked only once the address is proven,
  so its `emailVerified` is always true. An address from a provider that lowercasing would turn into
  another one is refused.

- 26ae5ec: A host can say how many syncs a workspace may run at once. The new optional `syncConcurrency` host
  service answers a whole number from 1 to 10, for scheduled syncs and for the syncs and backfills
  people start. The number is cut to three for each running worker, so one workspace leaves a slot for
  others. With no plugin, or when the service fails, it's two, as before.

## 0.22.0

### Patch Changes

- b6deed7: Retire an old master key after a rotation: `backcast rewrap-keys` (`docker compose run --rm worker rewrap-keys`) re-wraps every workspace data key with the current `BACKCAST_MASTER_KEY`, after which the old key can come off `BACKCAST_MASTER_KEY_PREVIOUS`. The worker warns at startup while any data key is still wrapped by an earlier key.
- 1233dfb: Only owners and admins publish reports, delete a report someone else made or one that's been published, save templates, and make or revoke share links. Members still make and edit report drafts and delete their own unpublished ones; the role is checked in the same transaction as each change, and the builder and report page hide what a member can't do and say who can. The Member role's description now says what members can do.
- c02e2d0: Removing a member, or leaving a workspace, now revokes everything that person made there that works without their sign-in: their API keys (the MCP key too), their share links, and the invitations they sent that haven't been accepted. Before, those kept working after the person was gone. The revocation happens in the same transaction as the removal and keeps the rows as **Revoked**; the remove and leave confirmations say what will stop working, for example "2 API keys and 3 share links they made will stop working." The Members, API keys, MCP and share links docs say so, and ADRs 0020, 0021 and 0037 record it.

  Upgrade: keys and links made by people who left before this release are not revoked by it; review **Settings > API keys** and each report's **Share links** for ones you no longer want.

- d6cbdb6: Security headers on every response. Pages send a Content-Security-Policy with a fresh nonce per request (scripts run only with it, no other site may frame the app, forms may only lead to this app and the platforms' consent pages), plus `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (share links and operate-as links keep their stricter ones) and a `Permissions-Policy` that turns off device features. Next no longer sends `X-Powered-By`. The bundled Caddy sends `Strict-Transport-Security` and drops its `Server` header; the self-hosting docs say what another reverse proxy should send.

  Upgrade: none with the bundled Caddy. Behind another reverse proxy, send `Strict-Transport-Security` from it.

## 0.21.0

### Minor Changes

- 6821dcf: Social posts links Instagram posts (ADR 0054): each one opens the address Meta gave for it, read
  from the account's next sync, as Facebook, LinkedIn and YouTube posts already link from their ids.
  A stored address opens only when it's on the post's own platform (`instagram.com`, and
  `tiktok.com` for TikTok's, once TikTok posts are listed); any other shows no link. The link's
  screen reader text now names the post's platform instead of saying Facebook.

  Upgrade: none. Instagram posts published before the connector's 60-day re-read stay without a link.

- c9e443d: Integrations lists Tatari as **No API yet**: its public pages mention a Reporting API, an S3 data
  feed and an MCP connector, but its developer portal publishes no endpoints, sign-in or file
  formats, and access to its platform needs Tatari's approval, so there's no public reference to
  build a connector against. The row says why and links to its issue (#354). Until then, a Tatari
  export can come in through the CSV file or Google Sheets connector.

  Upgrade: none.

### Patch Changes

- e4dd7c0: Affiliate metrics (ADR 0056), each Impact.com's own (`affiliate_sales@impact`): `affiliate_actions`, `affiliate_sales` and `affiliate_commission`, which count pending and approved actions and never reversed ones, and the ratios of sums `affiliate_commission_rate` and `affiliate_return_on_commission`. Split them by `affiliate.partner` (a partner's latest name) or `affiliate.state` (`pending` or `approved`). A day the connection synced with no actions reads 0. `affiliate_clicks` and `affiliate_conversion_rate` are in the catalog with no source yet. Affiliate sales are never added to revenue, and commission never to spend or ROAS. The generated metric reference gains an Affiliate page, and the API docs, OpenAPI, and the assistant's and MCP server's tool descriptions name the new breakdowns.

  Upgrade: none.

- 146c5a4: New Attentive connector package (issue #330, ADR 0055): a brand's SMS and email campaigns and journeys from the two CSV files Attentive writes to the brand's SFTP account each night, General Events and Conversions. Counts per message, channel and brand day: sends, deliveries (a text's are its sends, as the feed has no text delivery event), bounces, opens, clicks, opt-outs, and the orders Attentive attributes to each message. It keeps no subscriber data: the feeds' phone, email and client id columns are skipped as each row is parsed. It connects with the brand's SFTP host, username, and password or private key, optionally pinning the server's host key, holds its SFTP connections to the connectors' egress policy, starts with up to 30 days of history (what Attentive keeps), and re-reads 4 days. The docs have an Attentive page. Not synced yet: the warehouse and worker pick it up in following changes.

  Upgrade: none.

- be3df4b: Attentive as its own SMS and email source (ADR 0055). Its one-time messages load into the email tables as campaigns and its automated messages as flows, by channel, with the orders its Conversions feed attributes to them as `attentive_attributed_order`. Its texts feed the SMS metrics (`sms_clicks@attentive`, `sms_conversions@attentive` and so on) and its emails the email metrics (`open_rate@attentive`), never added into another platform's. Attentive's feed has no text delivery event, so a text's delivered is its sends: the catalog gains a rate-level source rule (`notFrom`, ADR 0058 item 2), and `sms_delivery_rate` has no Attentive source, so asking for `sms_delivery_rate@attentive` is refused, and a bare `sms_delivery_rate` leaves Attentive's rows out of both its parts, while its click and unsubscribe rates still read it. Effort discovery covers Attentive's messages. The metric reference lists Attentive where it feeds a metric. No migration.

  Upgrade: none.

- 955330a: Connect Attentive, in beta (issue #330, ADR 0055). Paste the brand's SFTP host, username, and password or private key (and, optionally, the server's host key fingerprint) under **Add a connection**; the login's one account is listed to pick, and the connection counts the brand's reporting days and takes its reporting currency. The worker syncs it about every 6 hours. Integrations lists Attentive as a connector, no longer **No API yet**; Postscript stays **No API yet**, linking #331. The docs' connector table marks Attentive Beta, and ADR 0055 records what was built.

  Upgrade: none.

- bd5c8f5: New Impact.com connector package (ADR 0056, issue #336): a brand's affiliate actions, counted per brand day by partner, state (pending, approved or reversed) and currency, with the sale amounts and commissions summed exactly. It connects with an API token's account SID and auth token, reads every program's actions by event date in ranges Impact accepts, backfills just under three years, and re-reads 90 days so approvals and reversals move each sale to its new state on its own day. No order id, customer, IP address or promo code is kept. No clicks yet: Impact documents no clicks-by-partner-by-day report that can be checked without an account. The worker syncs it.

  Upgrade: none.

- 0539858: Connect Impact.com, in beta (ADR 0056, issue #336). Paste an Impact API token's account SID and auth token under **Add a connection**; the token's one account is listed to pick, and the connection counts the brand's reporting days. Integrations has an Impact.com row, and lists Awin (#337) and Shopify Collabs (#338) as **No API yet**: Awin's public docs don't show what its transactions return, and no Shopify API reads Collabs' referrals or commissions. The connector table marks Impact.com Beta and explains both.

  Upgrade: none.

- 429c7ac: New Mailchimp connector package (ADR 0026): each email campaign that has sent, on the brand day it was sent, with its report's lifetime counts (sent, delivered, bounces, opens, clicks, unsubscribes) restated for 60 days, as HubSpot's marketing emails are. With a store connected to Mailchimp, the orders it attributes to each campaign and their total come too; with none they're unknown, never zero. It connects with a Mailchimp API key on the key's data center, checks on every run that the key still reaches the connected account, and reads counts only: no recipient, email address or activity record. RSS campaigns, automations and customer journeys aren't read: Mailchimp reports them as lifetime totals over many sends, with no day to put them on. A new docs page, Connectors → Mailchimp.

  Upgrade: none.

- 97ddd63: Mailchimp becomes a third email source (ADR 0026, amended at build). Its campaigns load into the email campaign tables as `send_channel` `email`, one row per campaign on the brand day it was sent, so every email input and rate has a Mailchimp source, `delivered@mailchimp`, `open_rate@mailchimp` and so on, never added to Klaviyo's or HubSpot's. **Email conversions** and **Email conversion value** gain Mailchimp as a source too, from the orders a connected store attributes to a campaign; an account with no store leaves them unknown. Each Mailchimp campaign becomes an email campaign effort. The worker syncs Mailchimp, and the generated email metric docs list it.

  Upgrade: none.

- ba13598: Connect Mailchimp, in beta: on a brand's **Connections**, add a connection, pick **Mailchimp**, and paste an API key made in the brand's Mailchimp account. Backcast lists the one account the key reaches, checks it can read the account's campaign reports, and connects it on the brand's reporting days and currency. Integrations gains a Mailchimp row (a key pasted once, no app), and the connector table, the connections how-to and the platform apps how-to list it.

  Upgrade: none.

- 96a4338: Omnisend becomes an email source (issue #339, ADR 0026 amended at build). The worker syncs Omnisend connections, and their campaigns and automations land in the email tables as campaigns and flows, by email, SMS and push. Every email metric and rate has an Omnisend source (`delivered@omnisend`, `open_rate@omnisend` and so on), never added into Klaviyo's or HubSpot's, and Omnisend's attributed orders and revenue are its `email_conversions@omnisend` and `email_conversion_value@omnisend`. Each campaign and automation with data becomes an effort.

  Upgrade: none.

- e18858f: Connect Omnisend, in beta (issue #339). Paste a brand's Omnisend API key under **Add a connection**; the key's one brand is listed to pick, and the connection counts the brand's reporting days. Integrations has an Omnisend row, and the docs have an Omnisend page and a row in the connector table.

  Upgrade: none.

- 4ca62f7: New Yotpo connector package (ADR 0047, #344): a store's published product and site reviews, counted by the day each was created in the brand's zone, by subject, star rating, verified buyers and Shopify product, from the store ID and API secret. Reviews are counted, never kept: no reviewer, email, order id, review id or text reaches Backcast, raw included. Unpublished, archived and syndicated reviews don't count. Each daily pass lists every review, so an unpublish or deletion leaves its day, and an hourly quick window reads the last two weeks.

  Upgrade: none.

- da5770a: Yotpo now names the products in the review product breakdown (ADR 0047, #344). Its reviews carry only the store's product id, so the connector looks the names up in Yotpo's product catalog (`GET /core/v3/stores/{store_id}/products` by `external_ids`, 100 a call, once per sync) with the same token, and `review.product` shows titles instead of ids. Only each product's name is kept. An account that can't read the catalog keeps its counts and shows ids, as before.

  Upgrade: none.

- 0adc04f: Yotpo's review counts land in the product review tables as their own source (ADR 0047, #344), so `new_reviews@yotpo`, `review_rating@yotpo` and the other review metrics read them, never added to Okendo's or Judge.me's. Yotpo's site reviews are `store` reviews under `review.subject`, and a breakdown by `review.product` names Yotpo's products by id, since its reviews carry no product name.

  Upgrade: none.

- c110064: Connect Yotpo, in beta (ADR 0047, #344): with the store's ID (app key) and API secret, pasted once and sealed like every credential. The connection takes the brand's reporting time zone, so reviews count on the brand's days. The worker syncs it; Integrations gains a Yotpo row for its saved logins, and the docs' connector table lists it.

  Upgrade: none.

- dd09ca9: New Skio connector package (ADR 0057, issue #350): a store's subscriptions from Skio's GraphQL API, one record per subscription line with its product, variant, price, quantity, interval, status (active, paused or canceled) and the reason picked in Skio's cancel flow, and a daily count of the active ones. It connects with the store's API token, only ever sends queries (a test fails the build on any GraphQL mutation in the package), backfills every subscription the store has had, and re-reads what changed since the last sync and the trailing two months. Built from Skio's docs, not yet checked against a real store. Not synced yet: the worker and warehouse pick it up in a following change.

  Upgrade: none.

- 30b88a9: Skio as its own subscriptions source (ADR 0057, issue #350). The worker syncs Skio, and its subscription lines land in `wh.subscriptions`, `wh.subscription_products` and `wh.subscription_snapshot` beside Recharge's, never added to them: new, canceled and active subscriptions, churn and their breakdowns now answer `@skio`. Skio writes no charges, so subscription charges, revenue and refunds stay Recharge's alone. Migration 0115 adds `paused` to `wh.subscriptions.status`: a paused subscription is neither active nor canceled, so a pause is never churn.

  Upgrade: migration 0115 runs on its own. Its down deletes paused subscriptions, which a Skio backfill reads back.

- e80ed96: Connect Skio, in beta (ADR 0057, issue #350). Paste a store's Skio API token under **Add a connection**; the token's one store is listed to pick, and the connection counts the brand's reporting days. The setup says plainly that a Skio token can change subscriptions, since Skio has no read-only tokens, and that Backcast only reads with it. Integrations has a Skio row, and the docs have a row in the connector table and on the platform apps page.

  Upgrade: none.

- 35709e3: The Fields page's metric templates gain an SMS group, next to Email (ADR 0058): revenue per SMS delivered and SMS placed order rate, each for Klaviyo and for Omnisend, over that platform's own texts delivered.

  Upgrade: none.

- 35709e3: SMS metrics (ADR 0058). Klaviyo's and Omnisend's texts, stored in the email tables since their first sync, become reportable with no resync: `sms_sent`, `sms_delivered`, `sms_failed`, `sms_clicks`, `sms_unsubscribes`, `sms_conversions` and `sms_conversion_value`, and the rates `sms_click_rate`, `sms_unsubscribe_rate` and `sms_delivery_rate`, each a ratio of sums. Each is asked for by source (`sms_clicks@klaviyo`). There's no SMS open rate, and SMS never adds into the email metrics, which don't change. The `email.*` dimensions split the SMS metrics too. The metric reference's Email page becomes Email and SMS, and the Klaviyo, Omnisend and query API pages say what the SMS metrics read.

  Upgrade: none.

## 0.20.0

### Patch Changes

- 78ed410: New CallRail connector package (ADR 0049): a company's inbound calls and form submissions, counted per brand day by tracking number, source, medium and campaign (and form name), with how many were answered, went to voicemail, came from first-time callers, were marked good lead or not a lead, and the values your team set. It connects with a CallRail user's API key, checks on every run that the key still sees the connection's company, backfills CallRail's 25 months, and re-reads 60 days so later scoring is counted. No caller's number, name, recording or form field is kept, and outbound calls are left out. The worker syncs it.

  Upgrade: none.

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

- b1e32bd: Data retention never deletes old months of review counts (ADR 0047): a brand's total reviews and
  lifetime rating add up every review since its first, so dropping a month would lower them in months
  still kept. Migration 0113 makes `drop_expired_partition` refuse `wh.review_daily` and
  `wh.review_product_daily`, and the retention job's kept-whole list names them.
- ca3ea18: LinkedIn Pages reads post snapshots (ADR 0052, section 6). A new `post_snapshots` stream reads each of the page's posts' lifetime counts from LinkedIn's share statistics (`shares=List(...)` and `ugcPosts=List(...)`, 20 posts a request) every 6 hours: daily for a post's first 30 days, then on days 60 and 90, and every post of the last 364 days once on a connection's first read. Each lands in `wh.social_post_snapshot` with impressions, unique impressions as reach, clicks, reactions as likes, comments and reposts; LinkedIn gives no views, video views or saves per post. A grant without `r_organization_social` lands nothing and says so in the stream's cursor for the Posts tab, while the page's totals keep syncing. Post engagements, post reach and posts measured (and their per-post forms) now read LinkedIn; post views and the post engagement rate say they have no LinkedIn source instead of answering no data, and posts published counts LinkedIn's posts.

  Upgrade: none.

- 01965bf: The Social posts page lists LinkedIn company pages (ADR 0052). Their posts link to LinkedIn, show LinkedIn's formats (document, poll, repost), can be put in a category by hand like any other post, and the activity timeline can draw impressions. When the grant lacks `r_organization_social`, the page names it and asks for a fresh LinkedIn sign-in instead of a Meta one.

  Upgrade: none.

- 7f71e18: The assistant's note drafts keep their card when a conversation reloads, the panel says "Drafting a
  note" while it drafts one, and the MCP guide lists `draft_note`.
- da2d949: New organic TikTok and Pinterest connector packages (ADR 0050), each its own source apart from TikTok Ads and Pinterest Ads.

  - **TikTok** reads one TikTok account through TikTok's Accounts API, signed in by the account holder through the workspace's TikTok app: video views (organic and paid, as TikTok counts them), likes, comments and shares by day, the follower total by day, and the posts the account published. Accounts with Advanced Access or verification add reach and follower gains and losses, and Verified Business Accounts bio link clicks; a figure an account's tier doesn't get is left empty, never 0. TikTok looks back 60 days, so history starts there and grows from the day the account is connected.
  - **Pinterest** reads a business profile's organic impressions, Pin clicks, outbound clicks, saves and engagements by day, and its follower count, through the same app, login and permissions as Pinterest Ads. A login offers its own business profile and the owner of each ad account it can read. Pinterest looks back 90 days.

  Both are in beta, built from the platforms' references. The TikTok Ads and Pinterest Ads packages export their clients for them to share.

  Upgrade: none.

- 1a77f76: Organic TikTok and Pinterest land in the organic social tables and the metric catalog (ADR 0050), each by its own source key, `@tiktok` and `@pinterest`, never added to TikTok Ads' or Pinterest Ads'. The worker syncs both.

  - New metric **Social outbound clicks** (`social_outbound_clicks`): clicks off the platform to a link the account set, a Pin's destination or a TikTok bio link.
  - TikTok answers social video views (labeled "organic and paid", as TikTok counts them), likes, comments, shares, engagements, outbound clicks (bio link clicks), reach, new followers, followers lost, net followers, followers and posts published.
  - Pinterest answers social impressions, social clicks (Pin clicks), outbound clicks, saves, its own engagements and followers. It has no social engagements or engagement rate rather than an undercount: build Pinterest's own rate as a custom metric of its engagements over its impressions.

  Upgrade: none.

- d5f195d: Connect organic TikTok and Pinterest, in beta (ADR 0050).

  - **TikTok**: the brand's account holder signs in through the workspace's TikTok app, once its TikTok Accounts permission is on and its account holder redirect URL (`/api/connect/callback/tiktok-account/`, ending in a slash) is allowed; or paste the app's ID and secret with a refresh token. The login lists the one account it was granted for. The TikTok row on Integrations shows the second redirect URL, and says TikTok needs the TikTok Accounts permission until a TikTok login works.
  - **Pinterest**: sign in through the same Pinterest app and permissions as Pinterest Ads, or paste a refresh token. The login offers its own business profile and the owner of each ad account it can read, once each.

  Upgrade: none. A self-hosted Backcast must be reachable at an https address without a port for TikTok's account holder sign-in.

- bcb7bac: A breakdown of reviews by product now says it leaves Judge.me's store reviews out (ADR 0047), with
  a `not_by_dimension` warning whose new `left_out` field names them (`review.subject` `store`).
  Charts show it as a notice. A `review.subject` filter that keeps store reviews out already, or an
  app with no store reviews in range, gets no warning.
- 757c244: New Judge.me connector package (ADR 0047): a shop's published product and store reviews, counted by the day each was created in the brand's zone, by subject, star rating, verified buyers and Shopify product, from the shop's domain and private API token. Reviews are counted, never kept: no reviewer, email, phone, IP address, review id or text reaches Backcast, raw included, and of the shop only its name and domain are read. Reviews awaiting curation, spam and archived reviews don't count. Each daily pass lists every review, so an edit, unpublish or deletion leaves its day.

  Upgrade: none.

- 168a968: Product review metrics from Okendo and Judge.me (ADR 0047, binding ADR 0022's review metrics): **New reviews**, **New review rating**, **Reviews** (every review to date), **Review rating** (the rating of all of them) and **New verified reviews**, each asked for as one app's own (`new_reviews@okendo`, `new_reviews@judge-me`) and never added together. Ratings are ratios of summed stars over summed reviews, never averages of averages. The catalog gains the `cumulative` aggregation for running totals: a period's value counts every day up to its last, so totals never add up across periods, and there's no data before the first review. New breakdowns `review.rating` (1 to 5 stars), `review.subject` (product or store) and `review.product`, usable in fields like every dimension. Metric reference docs gain a Reviews page.

  Upgrade: none.

- b65fb81: New Okendo connector package (ADR 0047): a store's published product reviews, counted by the day each was created in the brand's zone, by star rating, verified reviews and Shopify product, from the store's Okendo User ID and Merchant API key. Reviews are counted, never kept: no reviewer, email, order, review id or text reaches Backcast, raw included. Pending, rejected, syndicated and test reviews don't count. A daily pass lists every published review, so an edit, unpublish or deletion leaves its day the next morning.

  Upgrade: none.

- 4f3f0ef: Connect Okendo and Judge.me, both in beta (ADR 0047): Okendo with the store's Okendo User ID and Merchant API key, Judge.me with the shop's domain and private API token, each pasted once and sealed like every credential. Each connection takes the brand's reporting time zone, so reviews count on the brand's days. The worker syncs both; Integrations gains an Okendo and a Judge.me row for their saved logins, and the docs' connector table lists them.

  Upgrade: none.

- 0e8b646: New SEO metrics from Semrush (ADR 0022, as ADR 0036 changes it), each asked for as Semrush's own (`@semrush`). A domain's monthly figures: **Organic keywords**, **Estimated organic traffic**, **Organic traffic value**, **Backlinks**, **Referring domains** and **Authority Score**, levels as of a calendar month that answer only for one whole month of one domain in one market, never summed across months, domains or markets (`not_by_period` otherwise), and no data, never 0, for a month without a figure. Rank tracking: **Keywords tracked** and **Keywords ranked** beside the existing **Keywords in top 3** and **Keywords in top 10**, each campaign's latest checked day in the period, **Average rank** and **Visibility** as means over the keyword-days that report them, and **Estimated traffic from tracked keywords**. **Organic keywords in top 3** and **in top 10** join the catalog with no source yet. New breakdowns: `seo.domain` (the brand's own domain, or each competitor saved on the brand, which only this breakdown reads), `seo.market` and `rank.keyword`. The metric reference gains an SEO page.

  Upgrade: none.

- ce96a1d: Semrush can be connected, in beta (ADR 0022): paste your own Semrush API key (a Business plan with API units), pick a project's domain or type one, and the worker syncs its monthly figures, backlinks and Position Tracking rankings. The account picker says what reading costs in API units before anything is saved. Each Semrush connection has **SEO settings** for its market (the Semrush database) and the brand's competitors, up to 10 domains saved on the brand and read by every SEO connection of it, with an estimate of the units it spends a week and once for history. A key without API access or units is refused when connecting, saying which; a domain with no Position Tracking campaign says so on the connection while its other figures keep syncing. The demo brand gains Semrush data, with two competitors.

  Upgrade: none.

- 24d6604: Criteo campaign changes now show on charts (ADR 0053). Criteo has no change history the connector
  can read, so a new `settings_snapshot` stream reads each ad set's status (on or off) and bid
  strategy every 6 hours, and Backcast flags a change from one day to the next "on or before" the day
  it was seen. Budgets aren't compared: Criteo doesn't say which currency an ad set's budget is in.
  Choozle, AdRoll and MNTN have no campaign change flags: the APIs Backcast reads from them give no
  campaign settings.

  Upgrade: none.

- 8ee1e7e: Google Ads campaign changes no longer go missing when the login can't read the account's change
  history (ADR 0053). A new `settings_snapshot` stream reads each campaign's status, daily budget
  (only a daily one), and each ad group's status, every 6 hours. Backcast
  compares one day's with the day before's only while the change history is refused, as it does for
  Meta, so a connection never gets both, and each change is flagged "on or before" the day it was
  seen. The query API's `change_log_unavailable` warning now says `fallback: snapshot` for Google.

  Upgrade: none.

- 34d1d3c: Microsoft Advertising, LinkedIn Ads and Pinterest Ads campaign changes now show on charts (ADR
  0053). None of them has a change history the connector can read, so each gains a
  `settings_snapshot` stream, read every 6 hours, and Backcast flags a change from one day to the
  next "on or before" the day it was seen:

  - **Microsoft Advertising**: each campaign's status and daily budget, and each ad group's status
    and bid strategy.
  - **LinkedIn Ads**: each campaign's status and daily budget (LinkedIn has no ad groups).
  - **Pinterest Ads**: each campaign's status and, under campaign budget optimization, daily budget;
    each ad group's status, daily budget and bid strategy.

  Upgrade: none.

- 4b5b332: Snapchat Ads, Reddit Ads and Amazon Ads campaign changes now show on charts (ADR 0053). None of
  them has a change history the connector can read, so each gains a `settings_snapshot` stream,
  read every 6 hours, and Backcast flags a change from one day to the next "on or before" the day
  it was seen:

  - **Snapchat Ads**: each campaign's status, and each ad squad's status, daily budget and bid
    strategy.
  - **Reddit Ads**: each campaign's and ad group's status and daily budget, and each ad group's bid
    strategy.
  - **Amazon Ads**: each Sponsored Products campaign's status and daily budget, and each ad group's
    status.

  Upgrade: none.

## 0.19.0

### Patch Changes

- 67fd1f8: Ad clicks can be unknown (ADR 0051). A platform with nothing to click, like streaming TV, leaves
  clicks empty rather than writing 0. Clicks, CTR and cost per click then show no data for it instead
  of 0, and the click rates count impressions, spend and conversions only where clicks are reported.

  Upgrade: none.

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

- d765c0d: The Fields page has a tab per section (Fields, Lookups, Custom metrics, From your sources), each a link of its own (`?tab=`), loading only what it shows; an assistant draft opens on its own tab. The brand's Conversions page now holds what the brand counts: its online sales and leads halves (added and removed there, with the Dashboard reset choice after a change), the purchase and Google Ads lead actions under each, and the Google Analytics lead events, which show even with no ad accounts. Settings keep the brand's name, theme and logo.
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

- 270df78: The 0.18.0 upgrade notes say no action is needed, and an `Upgrade: none.` paragraph followed by an explanation no longer shows up as an action.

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
- 38abddd: Add the Criteo connector: daily campaign and ad set spend, displays, clicks and sales per
  advertiser, from Criteo's Marketing Solutions statistics, in the brand's reporting time zone and
  currency. Workspaces can add Criteo apps under Integrations and connect advertisers by signing in
  with Criteo (from a brand, or once for the workspace with its advertisers mapped to brands) or
  pasting a refresh token. Sales after a click and after a display stay two separate actions, never
  added together; post-click sales are Criteo's purchases. Every metric reads Criteo as its own source
  (`spend@criteo`, `ad_conversions@criteo`), and the Channel field template counts it as
  programmatic.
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
- 036e1da: Add the Snapchat Ads connector: daily campaign, ad squad and ad spend, impressions, swipe ups,
  video views and conversions per ad account, from Snap's Marketing API, in the account's own time
  zone and currency. Workspaces can add Snapchat apps under Integrations and connect ad accounts by
  signing in with Snapchat (from a brand, or once for the workspace with its accounts mapped to
  brands) or pasting a refresh token. Every Snapchat campaign becomes an effort after its sync. Every
  metric reads Snapchat as its own source (`spend@snapchat-ads`, `ad_conversions@snapchat-ads`); it's
  never added to another platform's numbers, and the Channel field template counts it as paid social.

### Patch Changes

- 0bf0c5e: The assistant can draft custom metrics for owners and admins (ADR 0037), from a metric template or its own steps. A draft changes nothing: it shows as a card under the answer, and the person opens it on the Fields page, changes anything in the builder, and accepts or discards it. It's checked as the builder checks a save, and the numbers in its name and summary are checked like an answer's. New read tool `list_metric_templates`.
- ea67622: The docs build again: the Integrations how-to no longer writes a bare `<connector>` in bold, which MDX read as an unclosed tag. CI now builds the docs site, so a page that doesn't compile fails the required check.
- f324170: A held weekly check of a stream's records (ADR 0041) now shows on the Health page, in its connection's row, and an owner or admin can accept its deletions there within a week. Accepting records who and when and queues the connection's sync, which runs the check once at its start on the ids it listed, sparing any record changed since. The daily sweep deletes listings a stopped worker left behind and the listed ids of held checks over a week old.

  The check's reason is now plain words: "The weekly check of deals found 24 of 120 deals no longer on HubSpot (20%), over the 10% limit, so nothing was removed." The Health page names a HubSpot connection's platform HubSpot, not hubspot.

  Upgrade: none.

- 245dba7: HubSpot deals deleted permanently, or while syncing was off, now leave Backcast (ADR 0041). Once a week, after a clean sync, the worker lists every deal HubSpot still has and removes the ones it no longer has from raw and wh. A pass that would remove more than a tenth of the deals (and more than 10) removes none. It's logged, and the reason is kept on the stream's sync state. The SDK adds `runLiveIds`, which stages the listing in batches of 5,000 and removes nothing when the listing fails or stops.

  Upgrade: none.

- 78d80a9: The assistant and MCP keys that can draft can draft lookups (ADR 0037). `draft_lookup` proposes names for a lookup's values with no name yet, or a new lookup with its entries, for an owner or admin to open on the Fields page and accept or discard. It's checked by the lookup card's own save in a savepoint that's rolled back, it only adds names, and the names it chose are checked for numbers. The chat's card reads **AI draft · lookup** and opens the lookup's card; MCP answers with the same address. The prompt's version is `2026-12-16.2`.

  Upgrade: none. MCP keys made with **Can draft** get the tool at once.

- a810776: Reports mark a value a lookup has no name for with "no name yet", in breakdowns and tables, linking an owner or admin to the Fields page's lookups. A report's filter by a lookup lists its names first, then the values with no name yet.
- aec9c9b: MCP clients can draft custom metrics (ADR 0037). Turning MCP on offers **Can draft**: a key made with it adds `draft_custom_metric`, which drafts for the owner or admin who made the key, answers with the draft's address on the Fields page, and flags every number in its text. Nothing changes until that person accepts the draft. Every key also gets `list_metric_templates`. Migration 0095 adds `api_keys.can_draft`, off for every key.

  Upgrade: none. Existing MCP keys can't draft; to let an assistant draft, turn MCP off and on again with **Can draft** ticked.

- d891c94: Removing a login on **Integrations** links the platform's own page for removing app access where it has one: Google's third-party apps and services, Meta's business integrations, Shopify's apps, LinkedIn's permitted services and HubSpot's connected apps.
- afe3d8d: The assistant and MCP keys that can draft can draft targets (ADR 0037). `draft_target` proposes a target on one of the brand's engagements, for an owner or admin to open on the engagement's page and accept or discard. It's checked by Add target's own save in a savepoint that's rolled back, it's internal unless it asks for shared (and a shared one still waits for the person to confirm), and its summary is checked for numbers. The chat's card reads **AI draft · target** and opens the engagement's targets; MCP answers with the same address. The prompt's version is `2026-12-16.3`.

  Upgrade: none. MCP keys made with **Can draft** get the tool at once.

## 0.17.0

### Patch Changes

- 71dba73: Connect once on **Integrations** and map to brands. Each row lists the workspace's logins for its connectors, with how many connections each serves and whether it needs reconnecting. Choozle and HubSpot have **Add a <name> login**: paste the key once for the whole workspace, then **Map accounts** lists every account it reaches with a brand to choose for each. Nothing is connected until you choose, and you can come back after adding a brand. New `providerConnections` query.
- 4bb9b53: Remove a login from **Integrations**. A login's page ends with **Remove login…**, which lists the connections it's the only login of before you confirm. Those connections stay, with their data, and pause until another login is linked. Nothing is revoked at the platform. New `removeLogin` query.
- 93174d9: Settings' **Apps** tab is now **Integrations**, at `/settings/integrations`. Links to the old `/settings/apps` address, including a `#<platform>` that opens a row, still land there.
- 271bfa9: Sign in from **Integrations**. Where a platform has an app set up (or Google, with the server's own client), its row offers **Add a <connector> login**, which signs in with no brand and goes on to map the accounts the login reaches to brands. Connect Google (several products at once) and Google Sheets stay a brand's.
- 0bae06c: Every row on **Integrations** says what its platform takes and where it stands, instead of "Not needed". Choozle and HubSpot show the workspace's logins for them ("No login yet", "2 logins", "1 needs reconnecting"), and CSV file says it's added by a file link per brand. `listLogins` lists every provider's logins when no provider is named.

## 0.16.0

### Patch Changes

- a09cf1f: A field family's standard metrics name the catalog key they land as (ADR 0044, Stack A step 5): `FamilyMetric.key`, such as `event_count` for GA4's `eventCount` or `spend` for Google Ads' `metrics.cost_micros`, filled in for GA4 and Google Ads, with `familyMetricKeys` to map a family's. Migration 0090 stores that map on each dimension pick (`connection_field_picks.family_metrics`), written by `saveFieldPick`, so a query can group a standard metric by a picked dimension. Nothing reads it yet.
- 91a3f43: GA4 implements the connector SDK's `fields` capability (ADR 0044, Stack A step 3), behind `BACKCAST_SOURCE_FIELDS`. Its catalog is the property's own, from the Data API's `getMetadata`, standard and custom fields alike, with rates GA4 gives without their parts, custom fields named for a person's details and revenue or cost metrics the login can't read marked as not offered. Picks are checked with `checkCompatibility`. Picked reads land each dimension with its scope's metrics and each metric by its scope's base dimensions, people counts per day, ISO week and month, fields GA4 renamed under their old ids, and fields it no longer has skipped. Picked reads report the property's hourly tokens and stop for the hour at half of what the standard reports left.
- 78ada0b: Google Ads implements the connector SDK's `fields` capability (ADR 0044, Stack A step 4), behind `BACKCAST_SOURCE_FIELDS`. Its catalog is Google's own, from the Google Ads API's field service: every segment and metric of the campaign resource and the campaign and ad group attributes, with rates not offered. Picks are checked against each field's `selectable_with`. A picked segment or attribute lands with the core measures Google reports by it (only the conversion columns by conversion action), a picked metric lands by campaign or ad group, and unique users land per week and month. Fields Google no longer lists are skipped.
- 2b68136: Picked dimensions in queries (ADR 0044, Stack A step 5), behind `BACKCAST_SOURCE_FIELDS`. `group_by` and `filter` take `<provider>.<field>`, such as `ga4.custom_event.form_id`: a dimension a team picked from a source, read from the pick's own rows. That source's standard metrics the pick landed (such as `event_count@ga4`) and its picked metrics of the same family split by it; any other metric answers null with `not_by_dimension`. Picked metrics that count people now answer at each stored day, week and month, never summed across them. New warnings: `overlapping_values` says a picked dimension's values overlap for a metric, so they have no total, and `picked_dimension_missing_connection` names a connection of the source that didn't pick the dimension. The OpenAPI spec is regenerated.
- d5feecf: Picked metrics in queries (ADR 0044, Stack A step 5, first part), behind `BACKCAST_SOURCE_FIELDS` with `BACKCAST_SOURCED_METRICS`. The query API takes `field.<name>@<source>`, such as `field.all_conversions_value@google-ads`: a metric a team picked from a source, read from its own pick on that source's connections, added over days and connections with amounts converted, never added to another source's. `meta.picked_fields` says what each one is on each connection (the platform's id and label, type, unit, aggregation, status, cadence), and the `picked_field_missing` warning names one the platform no longer offers. Queries wait for the picked stream's complete day, which the worker now records. The OpenAPI spec is regenerated.
- 41d7329: The connector SDK gains the `fields` capability (ADR 0044, Stack A step 1): a connector can declare its platform's field families, list the account's catalog, check a pick before it's saved and read picked fields as long rows. The SDK plans each read, lands the rows (zeros dropped, long values cut, email-shaped values redacted, 2,000 values a pick a day with the tail folded into `(other)`, a `sum` added and any other metric never added) and keeps each pick's own backfill, so a new pick loads its year without re-reading the others. A stream can list the config keys it reads (`readsConfig`), and a config change resets only the streams reading a changed key; changing the picks resets none. Connecting an account again keeps its picks. Nothing reads picks yet: GA4 and Google Ads implement the capability in later steps, behind `source_fields`.
- 1d2db8d: Storage for every source's own fields (ADR 0044, Stack A step 2). Migration 0087 adds `connection_field_picks`, the fields a team picked on a connection with their status and cadence, and two long warehouse tables they land in: `wh.picked_daily` (partitioned by month, one metric's value per pick, dimension values, day or `distinct` period) and `wh.picked_record_fields` (picked attributes of a record stream's records). Each carries `workspace_id` with Row Level Security forced, and goes with its connection. `@backcast/core` gains the pick's shapes (`FieldPickFields`) and the keys picked fields are asked for by (`<provider>.<field>`, `field.<field>@<source>`); `@backcast/db` gains helpers that save, pause, resume and remove picks, keeping the connection's config `picks` in step, and record each catalog read. Nothing writes picks yet: the Fields page does in a later step, behind `BACKCAST_SOURCE_FIELDS`.
- 0c8c3e0: The worker syncs picked fields (ADR 0044, Stack A), behind `BACKCAST_SOURCE_FIELDS` (off unless `on`). After a connection's standard streams, each sync reads the fields a team picked on it, for a connector with the `fields` capability, through the SDK's picked sync: each pick's recent days, then its year of history, a pick at a time. Rows land in `raw.records` and `wh.picked_daily` together (`pickedDestination`), one pick's rows replaced without touching another's. A pick is marked live once its history is in, and missing when the platform no longer has its field, keeping its rows. No connector implements `fields` yet; GA4 is next.

## 0.15.0

No changes in this release.

## 0.14.0

### Minor Changes

- 1a0c15f: The docs site can be built with a host's own sections added from `apps/docs/content/overlay/`. They join the sidebar before Roadmap, pages can carry an `editions` badge, and the build fails when an overlay page would take a core page's URL.

## 0.13.0

### Patch Changes

- 1993eb6: The docs were checked against the app and corrected throughout: the home, get-started, concepts, develop, connector and how-to pages. The get-started pages cover checking out a release and pinning its image, the `major.minor` image tag, creating the first account, the demo and the walkthrough, quick start options, the update notice's buttons, each platform's access to revoke on uninstall, and the next version's upgrade notes. The freshness page explains complete-through days and how reports stop at them, the warehouse page no longer describes the unbuilt `agg` schema, and the data model, plugins and roadmap pages are corrected.
- 4c60cc6: The docs show screenshots of Backcast from the demo workspace, in the reader's light or dark theme and at phone or desktop width, on the reports, connections, targets, engagements, efforts, members and assistant pages.
- 19a46a5: A field's rule can match when any of its conditions is true, not only all of them, and can hold a group of conditions that combines its own way, such as "platform is Google Ads, and the name contains brand or search". Rules saved before keep matching as they did.
- 08229ec: Google Ads no longer uses developer tokens, which Google retired on September 9, 2026. Backcast never sends one, even from a login saved with one, and the connector's credentials no longer include one. Migration 0069 deletes the developer tokens still stored under Apps and makes every platform app's client ID required; the Apps page no longer lists developer tokens.

  Google Ads access now comes from the access level of the Google Cloud project behind your Google client. A project with only Test access (`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`) now fails with a message saying the project needs Explorer, Basic or Standard access, with a link to Google's access levels page, and connecting through such a project says so instead of listing no accounts. The Add a Google client dialog and the docs explain access levels per Cloud project.

- 5e0337c: Owners and admins see when each member was last active on the Members page, such as "Active 3 days ago" or "Not active yet" (migration 0060). A member's own signed-in page loads, actions and assistant questions count, recorded at most once an hour per person and workspace, in the background so it never slows or fails a request. API keys, share link views and anyone operating as the member don't count.

  A host plugin can read the same times for daily and monthly active users with `lastActive(tx, workspaceId)` from `@backcast/db`, as `backcast_system`. Its signature is kept stable, like the migration exports.

- 7bb4a87: The docs have a metric reference, generated from the metric catalog by `pnpm metric-docs`: every metric's key, unit, default direction, how it's calculated, the connectors that feed it, the dimensions it splits by and its caveats, grouped by area. A test fails when the committed pages differ from what the catalog generates.
- 483bf48: The docs and the app are written in US English throughout ("organize", "color", "behavior"), and a lint check keeps British spellings out.

## 0.12.0

No changes in this release.

## 0.11.0

### Patch Changes

- 2c831d9: The Connectors page is now a hub: every connector with what it needs before you connect it (an OAuth app, an API key or nothing), how apps, logins, connections and brands fit together, what the first sync and hourly syncs do, and what each connection error means. "Add platform apps" is now the general guide to the workspace's Apps page: which platforms use an app, the redirect URL each needs, one app for every brand or one per brand, editing and removing apps, and the server's own Google client.
- d538379: Step-by-step setup pages for Klaviyo (the private API key and its four read scopes) and CSV files, and the TikTok Ads and Google Merchant Center pages brought up to the same standard: what each loads, what it needs, the platform-side steps, connecting a brand, troubleshooting each error, and what's stored.
- 2ac485f: Step-by-step setup pages for Meta Ads, Google Ads, Google Analytics 4, Google Search Console and Google Sheets, plus a shared "Set up a Google client" page. Each says what the connector loads, how far back and how often, the roles and app it needs, every step on the platform's side (redirect URL, scopes, API access levels, review and verification), how to add the app and connect a brand, what each error means on that platform, and what's stored.
- 1a76ea2: A step-by-step Shopify page: what it loads, which kind of app to make in Shopify's Dev Dashboard, the version's redirect URL and scopes, protected customer data access, the privacy webhooks, distribution and the IP allowlist, connecting a store, troubleshooting, and what's stored. How expiring tokens are refreshed, and that stores signed in through a public Shopify app before then should sign in again before April 1, 2027.
- 6c2d17c: The docs have a public Roadmap page, built from GitHub issues labelled `roadmap`: what's being built now, what comes next and what may come later, grouped by area, with each item's 👍 votes and Cloud / PRO items marked, plus what recently shipped. The same items are published as `roadmap.json` for the website. The connector roadmap moves onto it, under Connectors.

  Upgrade: none

## 0.10.0

### Patch Changes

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

- 32f2026: An uninstall guide for self-hosters: a final backup, removing the Compose stack, its volumes and images, the all-in-one image, or the database and roles on managed Postgres, and revoking what Backcast was given on each platform.
- 9d70388: Self-hosters get an upgrade guide: the versioning policy, a backup and a pinned image tag before
  each upgrade, step-by-step upgrades for Docker Compose, the all-in-one image and managed Postgres,
  skipping versions, checking the result and going back. A new Upgrade notes page lists what each
  version from 0.5.0 asks of an install. `/api/health` now also returns the running `version`, and
  the image answers `backcast --version`.

## 0.9.0

### Patch Changes

- 3885862: Show which sheets and CSV files feed each custom metric, and warn when one is summed across more than one. A sheet or CSV connection's card lists the custom metrics it **Feeds** and which other connections each is summed with. The query API adds `meta.custom_metrics` (each custom metric asked for, with the connections in reports that feed it) and a `custom_metric_mixed_sources` warning when a custom metric adds up rows from more than one connection, since custom metrics have no unit yet and the sheets' currencies or units may differ.
- aca2f66: `migrate up` now works on managed Postgres (Amazon RDS, Cloud SQL, Azure Database for PostgreSQL, Neon, Supabase), migrating as the admin user the service gives you. Self-hosting docs explain the steps.

  A database role permission changed. `backcast_system`, the role used for sign-in and for the few tasks that look across workspaces, no longer has `BYPASSRLS`. Instead, every table with Row Level Security has a `system_all` policy that lets that role, and only that role, see and write every row. Migration 0034 adds the policies first and removes the attribute after, in one transaction, so the role sees the same rows throughout. Where the migrating role can't change the attribute, it logs a notice and carries on; migrating down gives the attribute back where it can.

  Nothing is needed from you: run `migrate up` as usual. If one Postgres server holds several Backcast databases, upgrade them together, since roles are shared across the server.

## 0.8.0

### Minor Changes

- 85964db: Connect a CSV file by its link, public or behind an Authorization header, through the same wizard as Google Sheets: read its columns, map them, and its number columns load into the warehouse as custom metrics.
- 23d77e4: Optional email verification for password sign-up. Set `BACKCAST_EMAIL_VERIFICATION=on`, with email set up, and a password sign-up gets a confirmation link by email and can't sign in until it follows it; signing in before then sends a new link. Google and Microsoft sign-in never join an account whose address isn't confirmed. Off by default: without the setting, sign-up works as before. `createAuth` in `@backcast/auth` takes an `emailVerification` option with the sender.
- 87cdc40: A host deployment that builds the core inside its own workspace can set `BACKCAST_TRACING_ROOT` at build time, so the web app's standalone server traces its files from the host's root and includes the host's installed packages and plugins. A relative value resolves against the web app's folder. Without it, the build is unchanged.
- f465b38: With workspace subdomains on, invitation and connection-alert emails link to the workspace's own host, and a workspace can't take the shared host's label as its address. A new optional `slugPolicy` host service lets a host add its own rules for workspace addresses. Without the setting or a plugin nothing changes.
- 8dbbdf1: An optional mode serves each workspace on its own subdomain. Set `BACKCAST_WORKSPACE_DOMAIN` (with `BACKCAST_BASE_URL` directly under it), and `acme.<domain>` serves the workspace `acme` at `/`, while the shared host keeps sign-in, invitations, the workspace list, the APIs, OAuth callbacks and webhooks. `/w/<slug>` addresses move to the workspace's host. Without the setting nothing changes.
- 3203efd: With workspace subdomains on, one sign-in on the shared host covers every workspace's host: the session cookie is shared across the domain, signing in from a workspace's page returns there, and signing out anywhere signs out everywhere. Membership is still checked on every request. Without the setting nothing changes.

### Patch Changes

- 9304e30: Documents how Google and Microsoft sign-in and connected accounts work with workspace subdomains: redirect URIs stay on the shared host, and people come back to the workspace they started from.

## 0.7.0

### Minor Changes

- ab2e475: Backfill a range of days: owners and admins pick up to twelve months, through yesterday, on a connection or from Health, and the worker reads it again a month at a time on the connection's sync queue.
- b087552: Adding a connection offers the workspace's saved logins for that platform first, under **Use a saved login**, so connecting another brand's account doesn't mean signing in or pasting credentials again. `listLogins` in `@backcast/db` lists a workspace's logins for one provider, without their credentials.

## 0.6.0

### Minor Changes

- 239dd18: The account picker connects several accounts at once: tick every account that belongs to the brand, and each becomes its own connection. Long lists have a search box. An account the platform doesn't list can be connected by typing its ID (Google Ads, Google Analytics 4, Search Console and Meta Ads), checked with the platform before anything is saved. When a login lists no accounts, the page says why that usually happens on that platform, and a Google or Meta login whose list the platform refuses is still saved so its accounts can be typed.
- 7db4851: Backcast now tells you when a connection goes down. When a login needs someone to sign in again, or a stream fails two syncs in a row, the brand's Overview and Connections pages show a banner naming it, and the workspace's owners and admins get one email; they get one more when it's syncing again. Each owner and admin can turn the emails off for themselves under **Notifications**. Without email set up, the worker logs each alert instead.
- 17da177: Each brand has a **Conversions** tab: for a month, every Google Ads and Meta conversion action with its category, count, share and value, a check that Google's actions add up to its own conversions total, and Meta's overlapping types listed apart so nothing is counted twice.
- 0b7f4bf: `POST /v1/query` takes `group_by` and `filter` to split or filter by one of the brand's custom fields (ADR 0014). Grouped rows carry `dimensions`. Spend, impressions, clicks and the rates built from them split by campaign, with each rate a ratio of sums within its group; any other metric answers null with a `not_by_dimension` warning. With `compare`, both sides list the same groups in the same order.
- 83cde6c: Fields can be copied from another brand, keeping or replacing fields with the same key, and a brand's field can become the workspace's for every brand with **Use for every brand**.
- 44f21fb: Lead events move to the brand's Fields page. The GA4 key-event checkboxes stay, and names it hasn't reported yet are added one at a time as chips, each checked as it's added. Settings links there.
- 15213da: Each brand has a **Fields** tab: your own ways to group campaigns, such as channel or funnel stage, built from rules over campaign names, types, platforms and accounts. Every field shows what it resolves to over the last 30 days, with the spend no rule caught and examples of those campaigns. Owners and admins add and edit fields in a dialog whose preview updates as they type, with plain-language tests ("contains", "starts with", "has at least N parts") and a pattern test for regular expressions that explains a broken pattern before it can be saved. Fields can be turned off, removed, or reset to the workspace's.
- 4927ea3: Plugins can now register with the core. `@backcast/plugin-api` exports `definePlugin` and the first host services, both optional: a master keyring in place of `BACKCAST_MASTER_KEY`, and a sign-up policy in place of "first person, then invited". The web app and the worker read their plugins from the new `@backcast/plugins` package, which is empty in the core, and refuse to start if two plugins set the same service. A self-hosted install has no plugins and behaves as before.
- 7e6e3e7: Owners and admins choose which conversion actions count as a brand's purchases, on its **Conversions** tab. Attributed orders, revenue, ROAS and cost per order then count only those actions everywhere they're read: reports, targets and the API. The page warns when the choice would count the same purchases twice, for example Meta's pixel purchases beside its deduplicated total, a custom conversion beside the event it's built on, or two Google Ads purchase actions on one account. A query that adds up attributed purchases from more than one ad platform carries a new `attribution_overlap` warning.
- 6a350a1: Removing a connection is now quick, however much data it synced. The connection leaves the page, every report and every sync at once, with its efforts settled and its logins deleted as before; the worker deletes its data in the background, a month at a time, and retries until it's done. Connecting the same account again waits until that has finished.
- 0688124: Owners and admins can remove a connection from a brand's **Connections** page. After a confirmation, it deletes the connection, all the data it synced and its sync history, and the efforts found only in that account that are still as discovery left them. By default it also deletes the logins no other connection uses, with their saved credentials; untick the box to keep them. To stop syncing but keep the data, turn off **Load new data** instead.
- 1cc8b53: A new **Health** page in the workspace's menu lists every connection across all brands, with its state, when it last synced, the day it's complete through and why its last sync failed. Filter it to **Failing** or **Needs a login**; owners and admins can **Sync now** and pause or resume loading from it, and anyone can open the connection on its brand's page. The brand's **Connections** page shows the last error too. Backcast stores only the kind of failure (migration 0031), never the platform's message, which can quote account data.

### Patch Changes

- 6338633: **Make a key** on the API keys page now opens a dialog. The new key shows once in that dialog, with **Copy key** and **Done**, and is marked **New** in the list. Notices are now spruce-tinted in both themes instead of blue, so they sit on the green palette in dark mode.
- 409ee1d: Google OAuth clients are workspace apps now, like Meta and Shopify apps: add any number under **Apps**, and connect Google Ads, GA4 and Search Console through any of them. The server's own Google client (`BACKCAST_GOOGLE_CLIENT_ID`) is still used for signing in to Backcast and is offered for connecting after the workspace's own clients, so nothing changes for installs that set it. Migration `0025_google_clients` allows the new kind.

  Google Ads no longer asks for a developer token. Google retired them on September 9, 2026: API access belongs to the OAuth client's Cloud project, and the API ignores the header. The connector sends a token only for older logins that have one, the paste form drops the field, and the Apps page no longer offers developer tokens (any already added stay stored, unused).

- 08ed111: Confirmations are now a toast at the foot of the screen instead of a message left inside the form: saving a brand's name or its lead events, adding, changing or sharing a target, editing an engagement or an effort, changing efforts in bulk, and adding, editing or removing an app. A form inside a disclosure closes once it's saved. **Invite someone** on the Members page opens a dialog, which shows the new invitation link once; the invitation is then marked **New** under **Waiting to join**.

## 0.5.0

### Minor Changes

- 217cfd1: Backcast can send email, through any SMTP service (Mailgun, Amazon SES, Postmark, SendGrid, Resend, Microsoft 365 or your own server). Set `BACKCAST_SMTP_URL` (such as `smtp://user:password@smtp.example.com:587`) and `BACKCAST_EMAIL_FROM`. With it, **Send invitation** emails the invited person their link; the link is still shown once in case the email doesn't arrive. Without it, invitations work as before, with a link to send yourself.

  An `smtp://` connection must upgrade with STARTTLS before logging in (except to a server on the same machine). Each workspace can email up to 20 invitations an hour, each person 30 across workspaces, and the install 100 (`BACKCAST_INVITE_EMAILS_PER_HOUR`); past that, invitations still work with a link to send yourself. `@backcast/db` adds `invitationsSince` and `SystemDatabase.invitationsSince`.

  Migration `0021_invitation_emails` adds `invitations.emailed_at` and `emailed_by` (no foreign key, so leaving a workspace keeps someone's count): the caps count invitations actually emailed, so link-only invitations and failed sends use none of them. `@backcast/db` adds `setInvitationEmailed`.

- e37e448: Invite your team. Each workspace has a Members page. Owners and admins invite someone by email as a member or admin and get a link to send them, shown once, working for 7 days, once, and only for that address. The invitation page lets them create an account, or sign in, and join. Owners change roles; owners remove anyone, admins remove members, and anyone can leave, but a workspace always keeps an owner. Sign-up is open to the first account and to addresses with an open invitation. Migration 0020 adds `invitations` (only a hash of each token is stored) and lets members of a workspace see each other's name and email there. `@backcast/db` adds `listMembers`, `setMemberRole`, `removeMember`, `createInvitation`, `listInvitations` and `revokeInvitation`, and the system database's `invitationByToken` and `acceptInvitation`. The UI kit gains a `members` icon.
- 230d67f: Each brand has a Report tab: its report for a complete month, ready to print or save as a PDF. Results show the brand type's headline metrics against the month before and the same month a year before, in words. Targets show every engagement that ran that month, each target judged on that month. A chart shows the first metric by day. Reports show shared targets only unless "Include internal targets" is ticked, and the month and that choice live in the link. Printing leaves out the app's menu, tabs and buttons.
- 3d8ca5c: Your team can sign in with Google or Microsoft. Set `BACKCAST_GOOGLE_SIGN_IN=on` with `BACKCAST_GOOGLE_CLIENT_ID` and `_SECRET` (the same Google client that connects accounts) or `BACKCAST_MICROSOFT_CLIENT_ID` and `_SECRET` (an Entra app registration; `BACKCAST_MICROSOFT_TENANT_ID` limits it to one tenant, default `common`), and register `<base URL>/api/auth/callback/<google|microsoft>`. The sign-in page, and an invitation opened signed out, then offer **Continue with Google** and **Continue with Microsoft**. Who gets in doesn't change: the first account is made with a password, and after it people join by invitation. A provider can make a new account only for an invited address it vouches for; an account made with a password keeps signing in with its password. Google always vouches for the address; Microsoft does when its `xms_edov` claim says the address's domain is verified (add the `email` and `xms_edov` optional claims). Sign-in asks only for name and email, the access token is stored encrypted and the ID token not at all. `@backcast/auth` adds `socialProviders` and `allowSocialSignUp` to `createAuth`, and exports `microsoftEmailVerified` and `socialSignUpAllowed`.
- aa1bdc0: Each workspace adds its own platform apps under **Apps** in the menu: Shopify apps, Meta apps and Google Ads developer tokens, any number of each. One app can serve every brand, or each brand can have its own; when a platform has more than one, **Add a connection** asks which to sign in through. Google Ads signs in with the server's Google client under the developer token picked, so an agency whose brands sit under several manager accounts adds a token for each. Secrets are sealed with the workspace's key and never shown again.

  **Breaking for self-hosters:** `BACKCAST_META_APP_ID`, `BACKCAST_META_APP_SECRET`, `BACKCAST_SHOPIFY_CLIENT_ID`, `BACKCAST_SHOPIFY_CLIENT_SECRET` and `BACKCAST_GOOGLE_ADS_DEVELOPER_TOKEN` are no longer read. Add them under **Apps** instead. Logins already made keep working. Each Shopify app's privacy webhooks now go to the address its card shows, `/api/shopify/webhooks/<workspace>/<app>`; `/api/shopify/webhooks` is gone, so update the app's compliance webhooks URL. Only the Google OAuth client stays in the environment. Add each Shopify app to one workspace only: its privacy webhooks now erase only in the workspace whose address Shopify calls. On an install where the old environment app served several workspaces, logins made through it in the other workspaces are no longer erased automatically when a store uninstalls; reconnect those stores through the workspace's own app, or remove them under **Connections** when asked.

  Migration `0022_platform_apps` adds `platform_apps`, with row level security. `@backcast/db` adds `addPlatformApp`, `listPlatformApps`, `openPlatformApp` and `removePlatformApp`.

### Patch Changes

- 25934c4: Shopify shop/redact requests can no longer be lost to a restart. The webhook saves the request before it answers Shopify (and answers with an error, so Shopify retries, if it can't), and the worker carries it out as a `shopify.redact` job, retried with backoff. When Shopify can't say whether a token is revoked (an outage), the job tries again for up to a day before leaving that login for review. A `shopify.redact_sweep` job every 15 minutes sends any request not yet done again, however old, and logs at error level those still not done after a day. Each request records whether everything was erased or something was kept for a person to review.

  Migration `0023_shopify_redactions` adds `shopify_redactions`, with row level security. `@backcast/db` adds `recordShopRedaction`, `shopRedaction`, `finishShopRedaction`, `createShopRedactQueue`, `sendShopRedaction` and `SystemDatabase.pendingShopRedactions`. The sweep needs `DATABASE_SYSTEM_URL` on the worker; the job itself runs without it.

- c3af119: The docs say public beta, the connectors page lists what each source reads, and links between pages resolve.
- 1d87f04: Each release now publishes its Docker images to GHCR, for Intel and Arm: `ghcr.io/backcast-hq/backcast` (`:latest`, `:<version>`, `:<major>.<minor>`), which `docker/compose.yml` already uses, and the all-in-one `:quickstart`. The quick start no longer needs a checkout: `docker run` the published image.
- e4d8bac: Shopify's three privacy webhooks, at `/api/shopify/webhooks`. Each is checked against the Shopify app's secret. `customers/data_request` and `customers/redact` are acknowledged: Backcast never loads a Shopify customer's details, so there's nothing to return or erase. `shop/redact`, which Shopify sends 48 hours after a store uninstalls the app, answers at once, then in every workspace deletes the Shopify logins that store granted this app before uninstalling, and the connections they serve, with all the data loaded from them. A connection made by pasting the store's own custom-app token stays: signing in now records the app's client id with the login, and a pasted token is marked as pasted. Logins it can't judge (granted to a different app, made after the uninstall, or with a token Shopify doesn't plainly refuse) are kept and logged for a person to check. Every request is logged on arrival, and an erasure that skips anything logs an error asking for a check by hand. `@backcast/db` adds `shopifyLoginsFor`, `judgeShopifyLogins`, `eraseShopifyLogins`, `SHOP_DOMAIN`, `PASTED_SHOPIFY_APP`, `credentialsContext` and the system database's `workspaceIds`.

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- cca33f5: Each brand is an online store, a lead generation business, or both, chosen when it's added and changeable on its new Settings page. The Overview starts from the tiles that fit: revenue and orders for a store, leads and cost per lead for lead generation, and both for both. Migration 0018 adds `brands.business_type`; existing brands stay online stores.
- bd9baba: Add the documentation site for docs.backcasthq.com: a static Next.js and Fumadocs app in `apps/docs`, styled with the Contour kit, with getting started, concepts, connector and how-to pages. The connector guide moves from `docs/connectors.md` into it.
- bd9baba: Add a brand's Efforts page: every campaign, email and flow Backcast turned into an effort, opening on the ones not in an engagement yet, with filters for engagement, channel, status and dates. A brand's pages now share tabs (Overview, Efforts, Connections). The docs gain How-to > Organise efforts.
- e40c43c: Each brand has an Engagements tab: the engagements with their dates and effort counts, and a page for each showing its efforts. Owners and admins add engagements, rename them, set their dates, and archive or restore them.
- 16394ba: Each brand chooses which Google Analytics key events count as its leads, on its Settings page: tick the ones its GA4 reported in the last 90 days, or type names it hasn't reported yet. Leads, and cost per lead, are then the sum of those key events everywhere (ADR 0013, amending 0009). With none chosen, leads still has no source and says so. Migration 0019 adds `brands.lead_events`; `listKeyEvents` lists the key events a brand's GA4 reported.
- bd9baba: `POST /v1/query` takes `targets: true` and returns the targets set for the asked metrics on the brand's engagements and efforts that run during the asked days, with every value in force then. What an API key may see is fixed when it's made: shared targets only by default, so its answers never carry internal ones; a key made for internal use also gets internal targets (ADR 0011).
- 0fdee50: Targets on an engagement show how they're doing: On track or Off track while the period runs, Met or Missed once it's over, with the value so far against the target and, for metrics that add up over days, where pace would put it. Budgets to stay below are paced too. Each period is judged on the value in force on its last day, from finished, synced days only, read through the semantic layer. `@backcast/goals` adds the pure rules (`targetSpan`, `measuredSpan`, `valueForSpan`, `assessTarget`). Targets on efforts, and engagement targets that count only its efforts, say their progress isn't measured yet.
- 25a3e0f: An engagement's page lists its targets, each with the value in force today, its history, and an Internal badge until it's shared. Owners and admins add targets from the metric catalog, change a value from a day on, share a target after confirming, and delete targets.

### Patch Changes

- bd9baba: Add an API keys page to workspace settings, at `/w/<slug>/settings/api-keys` and in the workspace's menu. Owners and admins make keys for every brand or one brand, choose whether a workspace-wide key also sees internal targets (with a warning that such a key must never feed anything people outside the team see), copy the new key from the one place it's ever shown, and revoke keys after confirming. Members see the list read-only. The menu now lights only its most specific item for the current page. The "Query the API" guide says where to make a key.
- d07975f: Bring in the Confluence mark from backcasthq.com. `@backcast/ui` exports `Mark` and `Logo` (the mark beside the name) next to `Wordmark`. The app's sidebar, phone header and sign-in pages show the logo, the app and docs have a favicon and an Apple touch icon, and the docs nav shows the mark. Signed-out visitors get the icons too, so the sign-in tab isn't blank.
- 0b19917: Brand settings no longer assume a brand has both online sales and leads. A store shows an Online sales section and an "Add leads" button; a lead generation business shows Leads and an "Add online sales" button. Either half can be removed while the other remains. Removing leads keeps the chosen key events, so adding leads back restores them. The kind of business is still chosen when a brand is added.
- bd9baba: Sign in with Google, Meta or Shopify to connect an account, when the operator has set the platform's app: `BACKCAST_GOOGLE_CLIENT_ID` and `BACKCAST_GOOGLE_CLIENT_SECRET` (plus `BACKCAST_GOOGLE_ADS_DEVELOPER_TOKEN` for Google Ads), `BACKCAST_META_APP_ID` and `BACKCAST_META_APP_SECRET`, `BACKCAST_SHOPIFY_CLIENT_ID` and `BACKCAST_SHOPIFY_CLIENT_SECRET`. The authorization code flow asks for the narrowest scopes each platform offers (read-only, except Google Ads, which has none), with a signed, single-use `state` bound to the session, workspace and brand. The credentials it returns are checked and saved like pasted ones.
- bd9baba: Add a connection from the app by pasting credentials, for Shopify, Google Ads, Meta Ads, GA4, Search Console and Klaviyo. Owners and admins pick the platform from a brand's Connections page, paste what it asks for, then pick the account; the server checks both with the platform before saving anything. Pasted secrets are never shown again, not even after a mistake.
- bd9baba: Add a brand's Connections page, linked from its Overview: each connection's platform, account, time zone and currency, how each stream is syncing, and whether a login can reach it. Owners and admins can turn loading (`enabled`) and reporting (`in_reports`) on and off; members see the settings. `listBrandConnections` and `setConnectionSwitches` in `@backcast/db` read and change them inside the workspace.
- 6847222: Add a connector roadmap: every source Backcast may connect to next, grouped by what marketers use it for, with what each API needs and a priority (Next, Later, Considering).
- bd9baba: On a brand's Efforts page, owners and admins can tick efforts to assign them to an engagement (or none), archive or restore them, and rename an effort or set its dates. Members see the list only. The server checks the role on every change.
- bd9baba: Query logs (ADR 0004): each query made with a valid API key records its key, brand, metric keys, optional fields set, granularity, days, status, error code, row count and duration in `query_logs`, never the values asked for or answered. A daily worker job deletes rows older than 30 days. A log write that fails is reported and never changes the answer.
- bd9baba: Add **Sync now** to each connection on a brand's Connections page, for owners and admins. It queues the same job the dispatcher does, through the new `queueSync` in `@backcast/db` (which the dispatcher now uses too), so a connection is never queued twice or synced twice at once. `createSyncQueue` holds the sync queue's options in one place for the worker and the web app, and `listBrandConnections` now counts `logins.ready`: working logins not backing off.
