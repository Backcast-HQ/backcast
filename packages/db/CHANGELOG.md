# @backcast/db

## 0.24.0

### Patch Changes

- 2402471: **Forgot your password?** on the sign-in page mails a link that sets a new one (ADR 0065). It gives one
  answer for every address, whether or not it has an account. An account whose address was never
  confirmed becomes its address's owner's: its API keys and share links are listed, to keep the ones
  they know. Someone is told by email when how they sign in changes. Without email, `backcast
reset-password <email>` on the server prints a link.
- 9834cbf: Someone whose organization's sign-in asks them to sign in to their own account first, and who forgot its
  password or never made it, can set a new one from that page and is brought back to their organization's
  sign-in after (ADR 0064, 0065). A new password also ends an identity provider's answer that hasn't been
  used yet.
- @backcast/branding@0.24.0
  - @backcast/core@0.24.0
  - @backcast/reporting@0.24.0

## 0.23.0

### Minor Changes

- 0c65fc2: A host's plugin can serve a workspace on a domain of its own (CR-27, ADR 0063). `customHost` says
  whose domain a host is: it then opens that workspace's share links and no other's, and its pages.
  `customOrigin` puts the workspace's share links, invitations, connection alerts and the links in a
  plugin's email on the domain, and an unsubscribe link in it opens there. With no plugin, or for a host
  no plugin knows, nothing changes.
- 1e9b91a: People can sign in on a workspace's custom domain (CR-27, ADR 0063): they sign in on the shared host
  and come back with a one-use token that works for two minutes, in that browser, on that domain. The
  sign-in opens that workspace alone, and signing out on either host ends both. Migration 0126 adds
  `session_handoffs`.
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
- e375ad7: Plugins can ask for a written summary of a published report (`core.ai.summarize`), with the workspace's own model and limits. It's always a draft: every number is checked against a fresh run of the report, and those that don't trace come back named for whoever approves it. Run `backcast migrate` (0124). The worker calls the model too, so set `BACKCAST_AI_EGRESS_ALLOW` there as on the web app (Compose and the quick start already do); it won't start on an entry it can't read.
- 085fdbf: Plugins can list a workspace's published reports (`core.reports.published`) and make and revoke share links to them (`core.shareLinks`). A plugin's link shows on the report's page with the plugin's name, where owners and admins copy or revoke it like any other. Run `backcast migrate` (0120).
- af6e5b1: Migration 0130 adds `held_sign_ins`: a Google or Microsoft sign-in waiting for a password or for proof
  of the address, kept by hash for fifteen minutes and used once (ADR 0065). Nothing uses it yet.
- 42d014f: Links that set a new password (ADR 0065): good once, for half an hour. The new password ends every
  sign-in, on workspaces' own domains and through an identity provider too. Nothing makes one until the
  page it opens is there. Migration 0131 adds `password_resets`.
- f9ccffb: The database side of an email address's owner taking over an account made with it (ADR 0065): every
  earlier way in and every sign-in ends, and the API keys, share links and invitations the account made
  are revoked in every workspace. Nothing uses it yet. Migration 0129 lets the system role revoke share
  links, and marks a Microsoft sign-in whose address Microsoft did not vouch for.
- 26ae5ec: A host can say how many syncs a workspace may run at once. The new optional `syncConcurrency` host
  service answers a whole number from 1 to 10, for scheduled syncs and for the syncs and backfills
  people start. The number is cut to three for each running worker, so one workspace leaves a slot for
  others. With no plugin, or when the service fails, it's two, as before.
- cad34a6: Unsubscribe links for email a plugin sends to people outside a workspace: a page with one button that needs no account, and one-click unsubscribing from mail programs. Run `backcast migrate` (0121).

### Patch Changes

- ee707be: A membership or an invitation can give some of a workspace's brands instead of all of them (migration 0122). Row level security holds every table a brand owns, the warehouse included, to the member's brands, and shows none if their scope is ever missing. Nothing in the app sets one yet: everyone keeps every brand.

  An API key, share link or invitation made at the moment its maker was removed from the workspace could survive the removal and keep working. Removing someone now waits for what they're making and revokes it too, and changes to a workspace's people take their locks in one order, so accepting an invitation can't make one fail.

- 4a5b411: A `client` role for people a team reports to (migration 0123): read-only, always held to some brands, and refused by every page and action that doesn't let clients in. A client sees their brands' Overview, published reports and social posts, with shared targets and notes only. A plugin's email to `members` goes to the team and never to clients, its `replyTo` can't be a client's address, and `core.query` and `core.goals` give a client their own brands with shared targets, whatever is asked for. Nothing in the app gives the role yet.
- ae6da7b: A host's plugin can put its own name, logo and footer around share links and the app as a client
  sees it, and take "Powered by Backcast" off, with the `frame` host service (CR-27, ADR 0063). The
  logo is fetched, checked and served by Backcast. With no plugin, both look as before.
- 0dcaaf1: Making an owner or admin a member now revokes the invitations they sent that haven't been accepted. Until now those stayed open, so an admin who had invited a second address of their own as an admin could use it to become one again.

  Security: an admin made a member could return as an admin through an invitation they had sent earlier. If you've changed someone's role to member, check **Waiting to join** on **Members** and revoke any invitation you don't recognize.

- 98c3da3: Plugins can read a published report's values as plain data with `core.reports.run`: every page's modules with their titles, metrics, rows, comparisons and changes, as a share link's reader sees them.
- 0105835: Only owners and admins share a note, or change or delete a shared one, as with shared targets and share links: a shared note shows to anyone the brand reports to. Members still write, change and delete internal notes. Notes members shared before this stay shared.
- Updated dependencies [1783de2]
- Updated dependencies [eeb4712]
- Updated dependencies [e2dad9c]
- Updated dependencies [e3bccf7]
- Updated dependencies [8bb504e]
- Updated dependencies [cad34a6]
  - @backcast/branding@0.23.0
  - @backcast/core@0.23.0
  - @backcast/reporting@0.23.0

## 0.22.0

### Minor Changes

- 8e8d5b8: A new install's first account now needs a one-time setup code. Until now whoever reached the sign-up page first became the owner, and a public domain shows up in certificate logs minutes after it gets a certificate, so a scanner could claim an install before its operator. While there are no accounts, the web app prints a fresh code to its log each time it starts (`docker compose logs web`, or the quick start's own output), keeps only a hash of it, and the sign-up page asks for it. It works once, and stops working when the first account exists; restart the web app to print a new one. Invitations work as before, and a plugin's own sign-up rule replaces the code along with the rest of the core's rule.

### Patch Changes

- 032f73d: Refuse a master key that is malformed, a repeated byte or encoded text, and check it when the web app starts rather than on first use.
- b6deed7: Retire an old master key after a rotation: `backcast rewrap-keys` (`docker compose run --rm worker rewrap-keys`) re-wraps every workspace data key with the current `BACKCAST_MASTER_KEY`, after which the old key can come off `BACKCAST_MASTER_KEY_PREVIOUS`. The worker warns at startup while any data key is still wrapped by an earlier key.
- 1233dfb: Only owners and admins publish reports, delete a report someone else made or one that's been published, save templates, and make or revoke share links. Members still make and edit report drafts and delete their own unpublished ones; the role is checked in the same transaction as each change, and the builder and report page hide what a member can't do and say who can. The Member role's description now says what members can do.
- c02e2d0: Removing a member, or leaving a workspace, now revokes everything that person made there that works without their sign-in: their API keys (the MCP key too), their share links, and the invitations they sent that haven't been accepted. Before, those kept working after the person was gone. The revocation happens in the same transaction as the removal and keeps the rows as **Revoked**; the remove and leave confirmations say what will stop working, for example "2 API keys and 3 share links they made will stop working." The Members, API keys, MCP and share links docs say so, and ADRs 0020, 0021 and 0037 record it.

  Upgrade: keys and links made by people who left before this release are not revoked by it; review **Settings > API keys** and each report's **Share links** for ones you no longer want.

- Updated dependencies [bae0c6b]
  - @backcast/core@0.22.0
  - @backcast/reporting@0.22.0

## 0.21.0

### Minor Changes

- 3edd1c7: The warehouse gains the affiliate tables of ADR 0056, named for the subject so any affiliate network can fill them: `wh.affiliate_action_daily` (actions per day by partner, state and currency, with the count, sale amount and commission), `wh.affiliate_click_daily` (clicks per day by partner, where a network gives them) and `wh.affiliate_partners` (each partner's latest name). States are `pending`, `approved` and `reversed`, as of the latest sync. Impact.com's `affiliate_action_daily` stream has its warehouse mapping. Nothing about an order or a customer is stored.

  Upgrade: none.

- 6266fb6: `wh.social_posts` gains `permalink` (ADR 0054, migration 0117): the address a platform itself gives
  for a post, nullable, checked to be `https://` and at most 2,048 characters. The Posts tab's post
  listing returns it.

  Upgrade: run migrations. Posts already stored have no permalink until their next sync lists them.

- 30b88a9: Skio as its own subscriptions source (ADR 0057, issue #350). The worker syncs Skio, and its subscription lines land in `wh.subscriptions`, `wh.subscription_products` and `wh.subscription_snapshot` beside Recharge's, never added to them: new, canceled and active subscriptions, churn and their breakdowns now answer `@skio`. Skio writes no charges, so subscription charges, revenue and refunds stay Recharge's alone. Migration 0115 adds `paused` to `wh.subscriptions.status`: a paused subscription is neither active nor canceled, so a pause is never churn.

  Upgrade: migration 0115 runs on its own. Its down deletes paused subscriptions, which a Skio backfill reads back.

### Patch Changes

- Updated dependencies [e4dd7c0]
  - @backcast/core@0.21.0
  - @backcast/reporting@0.21.0

## 0.20.0

### Minor Changes

- bf17c0d: The warehouse gains the call and form submission tables of ADR 0049, named for the subject so any call tracking provider can fill them: `wh.call_daily` (inbound calls per day by tracker, source, medium and campaign, with answered, voicemail, first-time, scored and valued counts and talk time), `wh.form_submission_daily` (submissions per day by form name, source, medium and campaign) and `wh.call_trackers` (each tracking number's name and kind, never the number). They hold counts, never a record per call: no caller number, name, recording or form field is stored. Brands keep which CallRail calls and form submissions count as their leads (`lead_call_rule`, `lead_forms`, both `none` until chosen).

  Upgrade: none.

- 5f697dc: CallRail can be connected, in beta (ADR 0049): paste a CallRail user's API key, pick the brand's company from every company the key reaches, and the worker syncs its calls and form submissions on the brand's days, with values in the brand's reporting currency. A key whose user can't use CallRail's API is refused when connecting. On the Conversions page, a brand counting leads with a CallRail connection chooses which calls (every inbound call, first-time callers, answered calls from first-time callers, or calls marked Good lead) and which form submissions (every one, a visitor's first, or those marked Good lead) count as its leads, `leads@callrail`, never added to GA4's. CallRail joins Integrations, the connector table and the docs.

  Upgrade: none.

- de98539: Fields can be drafted (ADR 0037). Two kinds of AI draft, `field` and `field_change`, hold a new field of the brand, or new rules, fallback or name for one of its fields, as the field editor saves them. The Fields page opens one above the fields with who drafted it, its summary and its rules in words (a change shows the rules now beside the rules as drafted); **Review and accept** opens the field editor filled in, with its live preview, and **Accept** runs New field's or Save field's own save with every check again. A change to a field someone saved or removed since the draft was made says so and can only be discarded, so it never overwrites their change. A drafted name or value with a number the check couldn't trace keeps Accept off until it's changed or ticked as checked. AI drafts now return the subject they were drafted against. The assistant and MCP tools that make these drafts follow in the next change.

  Upgrade: none.

- 01965bf: The Social posts page lists LinkedIn company pages (ADR 0052). Their posts link to LinkedIn, show LinkedIn's formats (document, poll, repost), can be put in a category by hand like any other post, and the activity timeline can draw impressions. When the grant lacks `r_organization_social`, the page names it and asks for a fresh LinkedIn sign-in instead of a Meta one.

  Upgrade: none.

- 5afe453: Organic social days gain `outbound_clicks` (ADR 0050): clicks that take a person off the platform to a link the account set, such as a Pin's destination or a TikTok profile's bio link. It's kept apart from `clicks`, which stays on-platform clicks on content, and it's empty (no data, not 0) for YouTube, LinkedIn, Facebook Pages and Instagram.

  Upgrade: none.

- 1537002: The warehouse gains the product review tables of ADR 0047: `wh.review_daily` (each day's published reviews by subject, product or store, and star rating, with their rating sum and each platform's verified count, 0 on a day with none), `wh.review_product_daily` (the same product reviews by Shopify product, only the days a product had one) and `wh.review_products` (each product's title and handle from its latest review). Reviews are counted, never kept: no review id, reviewer, text or order lands anywhere. Okendo and Judge.me map into them, each under its own connection, so their counts are never added together.

  Upgrade: none.

- 2134693: The warehouse gains the SEO rank and domain tables of ADR 0022, in the shape ADR 0036 gives them so a second SEO provider joins without rewriting them: `wh.rank_keywords` (each tracked keyword's tags and search volume), `wh.rank_keyword_daily` (each checked day's position, visibility, estimated traffic and landing URL), `wh.seo_domain_monthly` (a domain's organic and paid figures as of a month, by market) and `wh.seo_backlinks_monthly` (backlinks, referring domains and the provider's own score as of a month). Every row carries its `provider` and is never added to another provider's. Brands keep the competitor domains their SEO connections read (`brands.seo_competitors`, up to 10).

  Upgrade: none.

- ce96a1d: Semrush can be connected, in beta (ADR 0022): paste your own Semrush API key (a Business plan with API units), pick a project's domain or type one, and the worker syncs its monthly figures, backlinks and Position Tracking rankings. The account picker says what reading costs in API units before anything is saved. Each Semrush connection has **SEO settings** for its market (the Semrush database) and the brand's competitors, up to 10 domains saved on the brand and read by every SEO connection of it, with an estimate of the units it spends a week and once for history. A key without API access or units is refused when connecting, saying which; a domain with no Position Tracking campaign says so on the connection while its other figures keep syncing. The demo brand gains Semrush data, with two competitors.

  Upgrade: none.

### Patch Changes

- b1e32bd: Data retention never deletes old months of review counts (ADR 0047): a brand's total reviews and
  lifetime rating add up every review since its first, so dropping a month would lower them in months
  still kept. Migration 0113 makes `drop_expired_partition` refuse `wh.review_daily` and
  `wh.review_product_daily`, and the retention job's kept-whole list names them.
- Updated dependencies [00f5887]
- Updated dependencies [de98539]
- Updated dependencies [9c0909d]
- Updated dependencies [bcb7bac]
- Updated dependencies [168a968]
- Updated dependencies [0e8b646]
  - @backcast/core@0.20.0
  - @backcast/reporting@0.20.0

## 0.19.0

### Minor Changes

- 67fd1f8: Ad clicks can be unknown (ADR 0051). A platform with nothing to click, like streaming TV, leaves
  clicks empty rather than writing 0. Clicks, CTR and cost per click then show no data for it instead
  of 0, and the click rates count impressions, spend and conversions only where clicks are reported.

  Upgrade: none.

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

- Updated dependencies [071f0ff]
- Updated dependencies [85a4e65]
- Updated dependencies [44c3fd2]
- Updated dependencies [c5d13dc]
- Updated dependencies [dd29922]
- Updated dependencies [144cb22]
  - @backcast/core@0.19.0
  - @backcast/reporting@0.19.0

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
- 3e0ffbc: Storage for the assistant's drafts (ADR 0037): migration 0094 adds `ai_drafts`, where a draft is its person's alone until they accept it, and the daily sweep expires open drafts after 14 days and deletes expired and discarded ones 30 days later. Nothing makes drafts yet.

  Upgrade: none. The migration runs on start.

- 4879815: Add the Amazon Ads connector: Sponsored Products spend, impressions, clicks and 7-day attributed
  purchases and sales per advertiser profile, by campaign, ad group, keyword and search term. Connect
  a profile by pasting a Login with Amazon client and refresh token in a brand, or paste the login
  once on Integrations and map its profiles to brands. Every metric reads Amazon as its own source
  (`spend@amazon-ads`, `ad_conversions@amazon-ads`); it's never added to another platform's numbers,
  and the Channel field template gives it a value of its own, Retail media.
- bef4869: Sign in with Amazon to connect Amazon Ads: migration 0098 adds the `amazon` platform app kind, so a workspace adds its Login with Amazon client under Integrations once and people sign in through it, picking the region (North America, Europe or Far East) the advertising accounts are in. A pasted refresh token still works.

  Upgrade: none. The migration runs on start.

- 38abddd: Add the Criteo connector: daily campaign and ad set spend, displays, clicks and sales per
  advertiser, from Criteo's Marketing Solutions statistics, in the brand's reporting time zone and
  currency. Workspaces can add Criteo apps under Integrations and connect advertisers by signing in
  with Criteo (from a brand, or once for the workspace with its advertisers mapped to brands) or
  pasting a refresh token. Sales after a click and after a display stay two separate actions, never
  added together; post-click sales are Criteo's purchases. Every metric reads Criteo as its own source
  (`spend@criteo`, `ad_conversions@criteo`), and the Channel field template counts it as
  programmatic.
- 770780e: HubSpot marketing emails (ADR 0026). The HubSpot connector gains a `marketing_emails` stream: each email that has sent, on the day it was published, with its sent, delivered, bounced, open, click and unsubscribe counts, re-read for 60 days. They land in the email tables as HubSpot's own source (`delivered@hubspot`, `open_rate@hubspot` and so on), never added into Klaviyo's, and each email becomes an effort. HubSpot attributes no orders to an email, so migration 0101 lets an email's conversions be unknown (all three columns null together), and email conversions stay Klaviyo's alone. A portal without Marketing Hub, or a key without the `content` scope, reads no emails and stays healthy.

  Upgrade: none. The migration runs on start. Add the `content` scope to a HubSpot key to load its portal's marketing emails.

- f324170: A held weekly check of a stream's records (ADR 0041) now shows on the Health page, in its connection's row, and an owner or admin can accept its deletions there within a week. Accepting records who and when and queues the connection's sync, which runs the check once at its start on the ids it listed, sparing any record changed since. The daily sweep deletes listings a stopped worker left behind and the listed ids of held checks over a week old.

  The check's reason is now plain words: "The weekly check of deals found 24 of 120 deals no longer on HubSpot (20%), over the 10% limit, so nothing was removed." The Health page names a HubSpot connection's platform HubSpot, not hubspot.

  Upgrade: none.

- 751282a: The first step of restating a record stream against its live ids (ADR 0041): a stream with `restateBy` may declare `liveIds` (how often, and an async listing of every group id the platform still has). The SDK adds `liveIdsDue` and `checkLiveIds` (the hold on a pass that would delete too much), and `StreamState` keeps when the last listing finished and started. Migration 0102 adds the staging tables `raw.live_id_listings` and `raw.live_ids` behind RLS, and three columns on `sync_state`. Nothing lists yet.

  Upgrade: none. The migration runs on start.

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
- Updated dependencies [60c7108]
- Updated dependencies [3e0ffbc]
- Updated dependencies [4879815]
- Updated dependencies [0bf0c5e]
- Updated dependencies [38abddd]
- Updated dependencies [62347bf]
- Updated dependencies [78d80a9]
- Updated dependencies [d5410a8]
- Updated dependencies [86636bc]
- Updated dependencies [a81f95d]
- Updated dependencies [036e1da]
- Updated dependencies [76e92f4]
- Updated dependencies [afe3d8d]
  - @backcast/core@0.18.0
  - @backcast/reporting@0.18.0

## 0.17.0

### Minor Changes

- a498410: Blends become custom metrics (ADR 0045). Migration 0093 copies each blend into a custom metric of the same key and name, across its sources (`metric.<key>`): a sum adds its parts, a ratio divides its sums times its multiplier, a calculated blend keeps its steps. Saved reports, report versions and templates, targets and custom metrics that read `blend.<key>` are rewritten to `metric.<key>`, and the blend tables go. The Blends section of the Fields page, the blend mark, a blend's parts under its number and beside it in CSV files, `blend.` keys, `meta.blends`, the rows' `parts`, MCP's `blends` and a target's `blend`, and the assistant's "blend not named" check are gone. A target on efforts across platforms still shows each platform's part, with no blend mark. Removed exports: the blend schemas of `@backcast/core` (`Blend`, `BlendDefinition`, `isBlendKey`, `QueryBlend`, `ToolBlend` and the rest), the blend helpers of `@backcast/db`, and `checkBlend`, `checkBlendDefinition` and `queryBlendedMetrics` of `@backcast/semantic`.

  Upgrade: blends are custom metrics now, asked for as `metric.<key>` instead of `blend.<key>`. Saved reports, targets and templates are rewritten for you; change saved API calls, MCP prompts and dashboards outside Backcast that ask for `blend.` keys or read `meta.blends` or `parts`. A blend's change log becomes one entry, as it stands. Back up before you upgrade: the down migration brings the blend tables back empty.

- b2947a5: A custom metric may read any sources your team picks (ADR 0045). The builder saves a custom metric whatever it reads: one of one source is still asked for as `metric.<key>@<source>`, and one of several as `metric.<key>`, with no source. There's no "it will be a blend" notice or **Save blend** button any more. In the query API, `meta.metrics` gives each custom metric's `source` (null across sources) and `sources`, every source it reads; one that adds more than one ad platform's own conversions carries `attribution_overlap`. Targets can be set on one. The demo's **Paid cost per order** is now a custom metric.
- 71dba73: Connect once on **Integrations** and map to brands. Each row lists the workspace's logins for its connectors, with how many connections each serves and whether it needs reconnecting. Choozle and HubSpot have **Add a <name> login**: paste the key once for the whole workspace, then **Map accounts** lists every account it reaches with a brand to choose for each. Nothing is connected until you choose, and you can come back after adding a brand. New `providerConnections` query.
- 4bb9b53: Remove a login from **Integrations**. A login's page ends with **Remove login…**, which lists the connections it's the only login of before you confirm. Those connections stay, with their data, and pause until another login is linked. Nothing is revoked at the platform. New `removeLogin` query.
- f5aee50: No move to sources and no blend offers (ADR 0045). Backcast no longer rewrites saved reports, templates, Dashboards and targets to sources (neither as the web app starts nor when a report is opened, restored or made from a template), and offers no ready-made blends: none at brand setup, on the Overview, on the Fields page or in place of a total. Migration 0092 drops the offers and the record of brands moved. A module that still names a metric without its source says "Pick a metric", naming it. A target's change log and Backcast's own history entries stay. Removed: `offerReadyMadeBlends`, `BLEND_TEMPLATES` and the other ready-made blend exports of `@backcast/semantic`, the offer helpers of `@backcast/db`, `pointTargetsAt` and `linkProviders` of `@backcast/goals`, and `migrateDefinition` and the rest of `@backcast/reporting`'s migrate module.

  Upgrade: nothing moves saved reports, targets or templates to sources any more. A module or target still on a metric without its source (`spend`) shows "Pick a metric" or isn't measured (`source_required`) until someone picks the metric on its source, or a custom metric your team builds over several sources. Open blend offers are dropped.

### Patch Changes

- 0bae06c: Every row on **Integrations** says what its platform takes and where it stands, instead of "Not needed". Choozle and HubSpot show the workspace's logins for them ("No login yet", "2 logins", "1 needs reconnecting"), and CSV file says it's added by a file link per brand. `listLogins` lists every provider's logins when no provider is named.
- Updated dependencies [a498410]
- Updated dependencies [b2947a5]
- Updated dependencies [575739c]
- Updated dependencies [484b533]
- Updated dependencies [31cad81]
- Updated dependencies [f5aee50]
- Updated dependencies [bcae581]
- Updated dependencies [a4eaa1d]
- Updated dependencies [6955e12]
  - @backcast/core@0.17.0
  - @backcast/reporting@0.17.0

## 0.16.0

### Minor Changes

- 5982125: Blends have a unit (ADR 0044, Stack B step 4): migration 0088 adds it, fills it in for existing blends from their parts (a sum is its parts' unit; a ratio times 100 a percent; an amount over anything else an amount; any other ratio a plain ratio), and requires it of a calculated blend. The semantic layer's blend check works it out where it can and takes the team's choice for a quotient or product. `meta.blends` gives each blend's `unit`, and a change of unit is in the blend's change log.

  Upgrade: none

- 9101414: Calculated blends (ADR 0044, Stack B step 3): a blend can now be built from a custom metric's filtered and calculated steps over any metric of more than one source, rates, blends and custom metrics included. `checkBlendDefinition` checks one on save as a custom metric is checked (loops through custom metrics and blends, units, rates, numbers, filters), and refuses one that reads a single source, which is a custom metric. Its parts are the metrics its own steps read, each answered under the filters above it, beside its value. A blend that another blend reads can't be deleted, only archived.

  Upgrade: none

- 0418167: Custom metrics in the database (ADR 0044, Stack B step 1): migration 0086 adds custom metrics and their change log, with the schemas and helpers to make, edit, archive, restore and delete them. A custom metric's definition is a tree of filtered and calculated steps over any metric with its source, a blend or another custom metric; it reads one source and is asked for as `metric.<key>@<source>`. One that a report, target, custom metric or blend reads can only be archived, and a blend a custom metric reads can't be deleted either. Nothing reads them yet, and they stay behind `BACKCAST_CUSTOM_METRICS`.

  Upgrade: none

- aea2c21: Targets on custom metrics (ADR 0044, Stack B step 5): migration 0089 lets a target name a custom metric (`metric.<key>@<source>`) or a picked field (`field.<id>@<source>`). With `BACKCAST_CUSTOM_METRICS` on, the target form lists the brand's custom metrics, a target on one is measured through the semantic layer and named with its source, and it's paced through the period only when the metric adds up over days.

  Upgrade: none

- f8b577a: Lookup tables in the database (ADR 0043, step 3): migration 0085 adds lookups, their entries and their change log, with the schemas and helpers to make, save whole, archive, restore and delete them. Each lookup names the values of one dimension of one source, and its key shares the brand's custom field keys. Nothing reads them yet, and they stay behind `BACKCAST_LOOKUP_TABLES`.
- ef41507: More for lookups on the Fields page (ADR 0043, step 5), behind `BACKCAST_LOOKUP_TABLES`: undo a change from a lookup's log, copy a lookup to another source with its entries, save one as a workspace lookup every brand with its source reads, change it for one brand and reset it, and pick a lookup in a field's rules, with the preview evaluating it.
- b2e0378: Lookups in reports and MCP (ADR 0043, step 7), behind `BACKCAST_LOOKUP_TABLES`: a report's breakdown and filter pickers list the brand's lookups under their source ("Funnel step · Google Analytics 4, from Event"), every report view, CSV and share page names them, a lookup a report or saved version reads can only be archived, and MCP's `list_dimensions` lists lookups with `kind: "lookup"` and the source, dimension and entry count they name. The demo brand gains an invented lookup naming its GA4 funnel events.
- a09cf1f: A field family's standard metrics name the catalog key they land as (ADR 0044, Stack A step 5): `FamilyMetric.key`, such as `event_count` for GA4's `eventCount` or `spend` for Google Ads' `metrics.cost_micros`, filled in for GA4 and Google Ads, with `familyMetricKeys` to map a family's. Migration 0090 stores that map on each dimension pick (`connection_field_picks.family_metrics`), written by `saveFieldPick`, so a query can group a standard metric by a picked dimension. Nothing reads it yet.
- e913b61: Picking a source's own fields, and reading picked dimensions in a team's own fields (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`. Server actions read a source's catalog and check, save, pause and remove picks through the connection's own login, never sending credentials to the browser; a pick something reads can only be paused. A custom dimension's rule, a lookup and a custom metric's filter can read a picked dimension such as `ga4.custom_event.form_id`, which the Fields page's editor now lists among the brand's dimensions.
- 9a924d1: The daily catalog read of picked fields (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`. Once a day, before a connection's picks are read, the sync asks the connector's catalog which picked fields the platform still has: a pick with a field gone is marked missing, one that's back resumes backfilling, and each dimension pick's family metrics are written again from the connector. A failed read fails nothing.
- 41d7329: The connector SDK gains the `fields` capability (ADR 0044, Stack A step 1): a connector can declare its platform's field families, list the account's catalog, check a pick before it's saved and read picked fields as long rows. The SDK plans each read, lands the rows (zeros dropped, long values cut, email-shaped values redacted, 2,000 values a pick a day with the tail folded into `(other)`, a `sum` added and any other metric never added) and keeps each pick's own backfill, so a new pick loads its year without re-reading the others. A stream can list the config keys it reads (`readsConfig`), and a config change resets only the streams reading a changed key; changing the picks resets none. Connecting an account again keeps its picks. Nothing reads picks yet: GA4 and Google Ads implement the capability in later steps, behind `source_fields`.
- 1d2db8d: Storage for every source's own fields (ADR 0044, Stack A step 2). Migration 0087 adds `connection_field_picks`, the fields a team picked on a connection with their status and cadence, and two long warehouse tables they land in: `wh.picked_daily` (partitioned by month, one metric's value per pick, dimension values, day or `distinct` period) and `wh.picked_record_fields` (picked attributes of a record stream's records). Each carries `workspace_id` with Row Level Security forced, and goes with its connection. `@backcast/core` gains the pick's shapes (`FieldPickFields`) and the keys picked fields are asked for by (`<provider>.<field>`, `field.<field>@<source>`); `@backcast/db` gains helpers that save, pause, resume and remove picks, keeping the connection's config `picks` in step, and record each catalog read. Nothing writes picks yet: the Fields page does in a later step, behind `BACKCAST_SOURCE_FIELDS`.

### Patch Changes

- 419f12b: The demo brand comes with custom metrics (ADR 0044): Brand search spend (a filter), Brand search share of spend and Meta cost per click (calculations over one source), and Paid cost per order (a calculated blend across Google Ads, Meta Ads and Shopify). They're made once, through the same checks as the Fields page's builder, and kept whatever `BACKCAST_CUSTOM_METRICS` says. The custom metric and blend helpers take a null maker for what Backcast makes.

  Upgrade: none

- e8a5fae: Templates and older report versions move to sources when used (ADR 0042), behind `BACKCAST_SOURCED_METRICS`. A report made from a template saved before metrics by source, an older version restored, or a host template's new version taken is moved to the brand's sources at once, as Backcast, with the same blends offered as the move of saved reports; Add tab shows a page template as it would read for the brand.

  Upgrade: none

- Updated dependencies [5982125]
- Updated dependencies [9101414]
- Updated dependencies [0418167]
- Updated dependencies [317831c]
- Updated dependencies [bf21b27]
- Updated dependencies [db9771f]
- Updated dependencies [fcb2fa8]
- Updated dependencies [f8b577a]
- Updated dependencies [11a12c6]
- Updated dependencies [b2e0378]
- Updated dependencies [674251d]
- Updated dependencies [a09cf1f]
- Updated dependencies [311269b]
- Updated dependencies [e913b61]
- Updated dependencies [2b68136]
- Updated dependencies [d5feecf]
- Updated dependencies [1d2db8d]
- Updated dependencies [0c8c3e0]
  - @backcast/core@0.16.0
  - @backcast/reporting@0.16.0

## 0.15.0

### Minor Changes

- eb20048: Blends know the targets that read them (ADR 0042, step 7), behind `BACKCAST_SOURCED_METRICS`. Accepting a ready-made blend points the brand's targets that were waiting for it, on the total it stands for, at the blend. A blend a target reads can't be deleted, and the Fields page offers **Delete blend** for one nothing reads.
- 138c7df: Blends in the database (ADR 0042, step 2): tables for a team's blends, their change log and the ready-made blend offers, with the schemas and helpers to make, edit, archive, delete, accept and decline them. Nothing reads them yet, and they stay behind `BACKCAST_SOURCED_METRICS`.
- 536893e: Owners and admins can hide a connector for the workspace from Settings → Apps, with a switch per connector in its platform's row. A hidden connector leaves every brand's **Add a connection** list, which says how many are hidden. Connections already made with it keep syncing and showing everywhere, and the switch says so before and after. Every connector shows until hidden. Migration 0081 adds `hidden_connectors`, behind row level security.
- 3467998: Google sign-in asks with incremental authorization (`include_granted_scopes`), so a Google product added later extends the same grant, and reads back the scopes Google granted. They're recorded on the login (`logins.granted_scopes`, migration 0080), and a sign-in whose product box was unticked on Google's screen adds nothing and says so plainly.
- f08cc25: Settings > MCP turns the MCP server on and off for a workspace. Turning it on asks what the key reads (all brands or one) and makes a dedicated read-only MCP key, shown once with the server URL and copy-ready setup for Claude Code, Cursor and Claude Desktop. **Make a new key** replaces it; **Turn off** revokes it, and `/mcp` then answers 403 to every key of the workspace, though the same keys keep working with `/v1/query`. Migration 0082 adds `workspaces.mcp_enabled` (off for new workspaces, on for existing ones with a live API key, so nothing that works today stops) and `api_keys.purpose`.
- 4b7d7ba: Blends in the query API (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: ask for a team's blend as `blend.<key>`, a sum or a ratio of sums of sourced parts, each converted on its own day first. Every row carries the blend's `parts`, `meta.blends` describes it, and a blend of several platforms' own claims warns `attribution_overlap`. A blend is checked against the metric catalog before it's stored.
- 41ecdb0: Reports read sources and blends (ADR 0042, step 6), behind `BACKCAST_SOURCED_METRICS`: a module takes metrics with their source (`spend@meta-ads`) and a team's blends, each labeled with its source ("Spend · Meta Ads"), and a blend is marked **Blend** with its parts one step away. The builder lists metrics by source, then blends; a CSV names each source and puts a blend's parts beside it. A blend a report reads can't be deleted, only archived.
- 7e4f378: What the move to sources changes is recorded as Backcast's (ADR 0042, step 9, behind `BACKCAST_SOURCED_METRICS`): a report's history entry can be Backcast's own, targets gain a change log (a target pointed at a blend a person accepted is now logged as theirs), an offer the migration makes keeps the old metric it replaces and that metric's value, and each brand's migration is recorded once it's done. Nothing writes these yet but the acceptance of a blend.
- 2a2f340: Targets read one source or a team's blend (ADR 0042, step 7), behind `BACKCAST_SOURCED_METRICS`. A new target picks a metric under the source it reads, or a blend, and says so ("spend from Meta Ads"); a blend's target is marked **Blend** and lists each part's value. A target set before on a metric that adds several sources together isn't measured, and says which sources it added, until the team sets one on a source or a blend. MCP's `target_pacing` gives that as `source_required`.

### Patch Changes

- c6b3a10: The account picker is clearer about what it will do. An account the brand already has is marked **Connected**, and one this login already serves can't be ticked or counted again. **Connect accounts** stays off, with the reason beside it, until an account is ticked. When only some accounts connect, the page links to the Connections page, where the ones that did are marked **New**, and keeps the failed ones on screen with their reasons.
- Updated dependencies [430dba1]
- Updated dependencies [138c7df]
- Updated dependencies [d3c94f6]
- Updated dependencies [4b7d7ba]
- Updated dependencies [1b9ca86]
- Updated dependencies [41ecdb0]
- Updated dependencies [7e4f378]
- Updated dependencies [a120052]
- Updated dependencies [b07f5cb]
- Updated dependencies [124b783]
- Updated dependencies [2a2f340]
  - @backcast/core@0.15.0
  - @backcast/reporting@0.15.0

## 0.14.0

### Minor Changes

- 7c30bcb: Each new account remembers where its sign-up came from: the first-touch `utm_source`, `utm_medium` and `utm_campaign` on the sign-up page's URL, kept in `users.signup_source` (migration 0073), or null when it had none. Sign-ups through Google and Microsoft keep them too, carried across the provider's round trip in a short-lived cookie. The app shows it nowhere; a host plugin reads it with `signupSource(tx, userId)` from `@backcast/db`, as `backcast_system`, a stable contract like `lastActive`.
- 409e25e: The worker records each run of a connection's sync job in a new `sync_runs` table (migration 0074): when it started, and whether it succeeded or failed and when. A host plugin reads each workspace's sync backlog and sync minutes with `syncJobs(tx, { workspaceId?, since })` from `@backcast/db`, as `backcast_system`, without reading pg-boss's tables. It's a stable contract like `lastActive`, and it includes the jobs still queued. Runs are kept 35 days after they end, and the daily sweep deletes them after that.
- b62c06b: A host plugin can delete a workspace for its own processes, with no signed-in session, through `core.workspaces.deleteWorkspace` and cancel one with `core.workspaces.cancelWorkspaceDeletion` (ADR 0039). Both are offered in the web app and the worker.
- 7b87162: A workspace can be scheduled for deletion (ADR 0039). While scheduled it's locked: its API keys, share links and invitations stop working and nothing syncs. When its time comes, the worker shreds its data keys and stored credentials, deletes its warehouse rows a connection, table and month at a time, then the workspace, its jobs and the accounts of people left in no workspace, keeping only a tombstone with no client data. Owners are emailed when deletion is scheduled and when it's done. Migration 0075 adds the schedule to workspaces and the `workspace_deletions` tombstone.
- 290c3f5: Owners can delete a workspace from Settings > Workspace (ADR 0039). They must have signed in within the last 15 minutes and type the workspace's address to confirm. The workspace is locked at once and deleted after 7 days. Until then every page shows when it goes, owners can cancel, and other members can leave. While it's locked, changes, the assistant, report exports, connecting accounts and sessions as a member are refused.

### Patch Changes

- 406d3f1: A plugin can start a session as a member (`sessions.operateAs`) from the worker as well as the web app. The link's host comes from the install's settings (`BACKCAST_BASE_URL` and `BACKCAST_WORKSPACE_DOMAIN`), built by `@backcast/core/hosts`, and both processes start a session through one `beginOperateAs`, with the same checks: https except on localhost, the host's `onOperateAs` before the link is returned, and the TTL.
- ffb330a: A plugin can resend a verification email or an invitation for a host's support staff, through `core.support` in its `start`: `resendVerification(userId)` and `resendInvitation(workspaceId, invitationId)`. Each sends the same email the app sends, within the same hourly limits, and nothing a customer sends can reach them. An invitation sent again is replaced by a new one, whose link works for seven days; its id comes back as `invitationId`.
- Updated dependencies [406d3f1]
- Updated dependencies [7c30bcb]
  - @backcast/core@0.14.0
  - @backcast/reporting@0.14.0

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

- 1993eb6: A brand's Overview shows its Dashboard: a saved report made from the new Dashboard starter and published the first time anyone opens the brand (migration 0056). Edit opens it in the report builder. The Reports list pins it first with a badge, it can't be deleted, and resetting it to the starter puts the starter back into its draft.

  The Overview's dates are the Dashboard's controls, so an old Overview link with a range, comparison or metric opens on the Dashboard's defaults. The assistant reads the period from the Dashboard too.

  When a brand's kind of business changes, its Dashboard follows if nobody has edited it: it's reset to the new kind's starter and published. If it was edited, Settings asks whether to keep it or reset it, says what a reset replaces, and keeps the old one in History.

- 92cc6e7: A brand can have a logo, a PNG, JPEG or WebP up to 512 KB, uploaded under Logo in its Settings, with a background color for a logo drawn in white. It shows in the brand switcher, the Brands list and the brand's share links, is kept in the database (so it's in every backup), and is deleted with its brand.
- 1993eb6: A brand can have its own accent color, a preset or a custom color, under Theme in its Settings. Its pages, menu, reports and share links take it, in light and dark mode (ADR 0029): the color theme is derived from the one accent, with text contrast checked to WCAG AA and six chart colors that stay distinguishable with normal vision and with red-green color blindness. Migration 0057 adds the brand's accent, logo background and logo table.
- 3b9cc7c: Connectors can pseudonymize a person's platform ID with `ctx.pseudonymize(id)` (ADR 0034). It returns the lowercase hex HMAC-SHA256 of the ID under a key for the workspace, which the runner derives from the workspace's earliest data key; the connector never sees the key. The same ID gives the same pseudonym in every connection of a workspace, one that can't be linked to another workspace's, and it survives data key and master key rotation.

  The SDK's `testContext` pseudonymizes under a fixed `TEST_PSEUDONYM_KEY`, or under `pseudonymKey` to stand in for another workspace. The change is additive: no existing connector changes.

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
- 796d129: A brand chooses which Google Ads conversion actions count as its **Ad leads**, on its **Conversions** page beside its purchase actions (ADR 0032). Migration 0062 stores the choice. **Ad leads** and **Cost per ad lead** add Google's chosen actions to Meta's and LinkedIn's lead forms, with Google's spend. Until a brand chooses, Google adds no ad leads.
- 5e0337c: Owners and admins see when each member was last active on the Members page, such as "Active 3 days ago" or "Not active yet" (migration 0060). A member's own signed-in page loads, actions and assistant questions count, recorded at most once an hour per person and workspace, in the background so it never slows or fails a request. API keys, share link views and anyone operating as the member don't count.

  A host plugin can read the same times for daily and monthly active users with `lastActive(tx, workspaceId)` from `@backcast/db`, as `backcast_system`. Its signature is kept stable, like the migration exports.

- d57c9a2: Operate as (ADR 0030): a plugin can start a time-limited session as a workspace member, so a host's support staff, or an admin helping a colleague, sees exactly what that member sees.

  - Plugins get `core.sessions`, with `operateAs`, `endOperateAs` and `current`. It's optional on `CoreServices`, so code that builds one still compiles. A new optional host service, `onOperateAs`, hears when each session starts and ends.
  - A session opens from a one-use link that works for 2 minutes, lasts at most 30 minutes, never renews, needs https (except on localhost), and leaves the member's own sign-in alone. Migration 0059 stores sessions, keeping only hashes of the link's and the session cookie's tokens.
  - A session is read only unless the plugin asks for `write`, and even then the server allows only a listed set of changes to a brand's setup and reports. It refuses changes to members and roles, API keys, connection credentials, sharing and billing, adding brands, backfills, deletes, and the member's own settings.
  - Every page shows a banner that can't be closed, with **End session**, and hides the host's own links. Logs scrub a link's token from its path.

- 8e5fac0: Reports by country and region (ADR 0031). Backcast now records where sessions, orders and sales happened, at state or province level and never finer:

  - GA4 adds a stream of sessions by country, region and channel group.
  - Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on the order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place.

  Queries group and filter by `geo.country` and `geo.region`: GA4 metrics (all but leads), and Shopify orders, sales and AOV by each order's place. Other metrics answer null with `not_by_dimension`. The report builder offers both as breakdowns, and reports show a country by its name.

  A report chart by country or by state or region can be drawn as a map: one metric shaded on the world by country or on US states, with the largest places listed under it and every place in a table. The outlines (US Census Bureau and Natural Earth, public domain) are served by Backcast itself and fetched only by a page with a map.

  The demo brand's sessions and orders are spread across every US state and a few places abroad.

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
- 65aaf1a: Backcast tells you when a new version is out. Once a day the worker checks GitHub's public releases, sending nothing about the install (migration 0058). Owners and admins then see a notice when a newer release is out, with links to its release notes and the upgrade guide. A release after a security fix shows as a warning that can only be put off until the next day, and workspace owners get one email about it when email is set up. Set `BACKCAST_UPDATE_CHECK=off` to turn the check and the notice off.

  Upgrade: none

- 1993eb6: A YouTube connector, and organic social reporting (ADR 0022). Connect a YouTube channel by signing in with Google through one of the workspace's Google clients and picking the channel, or by pasting a client and refresh token. YouTube is listed under Apps beside the other Google connectors, and its docs page covers setup and what it loads. For one channel, it reads:

  - daily views, watch minutes, likes, comments, shares, and subscribers gained and lost, in Pacific days, restated for 60 days;
  - each day's top 200 videos, with titles, formats (video, Short or live) and lengths, and an `(other)` row for the rest of the day;
  - each day's views and watch time by traffic source and content type, restated for 60 days;
  - the channel's subscriber and public video counts, as read each day.

  The data lands in new organic social tables that every organic social source will share (migrations 0071 and 0072): accounts, posts, each account's daily totals, a daily breakdown by post that still adds up to the totals, traffic sources, and a daily snapshot of follower and post counts. A figure a platform doesn't report is empty, never 0.

  New metrics: social impressions, video views, watch time, clicks, likes, comments, shares and engagements; follower gains, paid gains, losses and net change; and the follower count, which adds up each account's latest count in the period. Average view duration and social engagement rate count only the rows that report both their parts. A value that includes YouTube's rounded subscriber count carries a `rounded_count` warning. Video views, watch time and average view duration split by the new `social.traffic_source` and `social.content_type` dimensions.

  The demo workspace has a YouTube channel: a year of long-form videos, Shorts and live tastings, with traffic sources, each day adding up exactly to the channel, and a rounded subscriber count.

### Patch Changes

- 97d4e6b: The quick start loads its demo safely on slow machines. A demo load that runs past five minutes is
  no longer given up on and started again from the beginning: the running load keeps its job alive,
  and a retry waits for a load still in progress and then finds the demo loaded instead of loading
  it a second time.
- Updated dependencies [1993eb6]
- Updated dependencies [1993eb6]
- Updated dependencies [1993eb6]
- Updated dependencies [19a46a5]
- Updated dependencies [f27bdb0]
- Updated dependencies [c272583]
- Updated dependencies [bf88b41]
- Updated dependencies [d57c9a2]
- Updated dependencies [a0f085a]
- Updated dependencies [8e5fac0]
- Updated dependencies [480d422]
- Updated dependencies [eeddd9c]
- Updated dependencies [1479048]
- Updated dependencies [265d003]
- Updated dependencies [6929e9d]
- Updated dependencies [ddad6d3]
- Updated dependencies [a57657c]
- Updated dependencies [c277224]
- Updated dependencies [65aaf1a]
- Updated dependencies [1993eb6]
  - @backcast/core@0.13.0
  - @backcast/reporting@0.13.0

## 0.12.0

### Minor Changes

- 7c4c407: A HubSpot connector (ADR 0022), connected with a HubSpot service key or a private app's access token. It reads new contacts per day by lifecycle stage and original source, as counts with no contact data; and deals as records, replaced whole when they change and removed when HubSpot archives them. Marketing emails aren't loaded yet (#104). A HubSpot connection counts the brand's reporting days. New catalog metrics: `crm_contacts`, `deals_created`, `pipeline_created`, `deals_won`, `deals_lost`, `deals_closed`, `won_revenue`, `won_deals_with_amount`, `deal_win_rate` and `average_deal_size`. Migration 0042 adds `wh.crm_contact_daily`, `wh.crm_deals` and `wh.crm_pipelines`, and the `hubspot` platform app kind. A group-restated warehouse mapping can now upsert names into a dimension table, as window mappings do. See "HubSpot" in the connector docs.
- 282735f: Saved reports can be duplicated: **Duplicate…** on a report makes a new, unpublished report from its draft, keeping its template and any lock, and opens it in the builder.

### Patch Changes

- b325694: Migration 0049: `drop_expired_partition` refuses a `wh.crm_deals` partition, whoever calls it, so HubSpot deals are kept whole under data retention in the database as well as in the retention job.
- 98bb177: Data retention (ADR 0025) keeps HubSpot deals whole. The daily job never drops `wh.crm_deals` partitions, and deal loads take no floor, so a deal created before the limit and won later still counts, and no win leaves a month that is still kept. HubSpot deal rows in raw are now dated by the deal's last change, with its creation instant beside them, so raw's limit never drops a deal that is still changing.
- Updated dependencies [08a9c0a]
- Updated dependencies [979225d]
- Updated dependencies [95e3dad]
- Updated dependencies [5238ea2]
- Updated dependencies [d9071e3]
- Updated dependencies [dbfe811]
  - @backcast/reporting@0.12.0
  - @backcast/core@0.12.0

## 0.11.0

### Minor Changes

- aa44345: The AI assistant's server side (ADR 0024): a turn runs the eight MCP read tools in process, as the person on one brand, plus an exact `compute` tool; every number in the answer is checked against the turn's queries, run again, and flagged when it doesn't trace; conversations are saved privately per person, with a usage row per answer, a rate of 30 questions in 10 minutes and the workspace's monthly token limit. The MCP read tools now take a reader rather than an API key (no change to what they answer), and the data marking moves to `@backcast/core`. Real-model evals run in a manual or nightly "AI evals" workflow when a key is set, never in PR CI.
- 0e198e6: AI provider settings for the assistant (ADR 0024), under Workspace > AI. Owners and admins pick a provider (Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint, with Ollama and LM Studio presets), a model, an optional base URL and monthly token limit, and the workspace's own API key, then test the connection. The key is sealed with the workspace's key, bound to its provider and base URL, never shown again or logged; changing the provider or base URL needs the key again. Base URLs may reach your own network unless `BACKCAST_AI_PRIVATE_URLS=off`, and never a cloud metadata address. Migration 0040 adds the settings, conversation and usage tables. See "Set up the AI assistant" in the docs.
- 2211eb7: Add the Choozle connector: daily programmatic campaign spend, impressions and clicks per account,
  summed exactly from Choozle's ad groups and loaded into the same ad tables as the other ad
  platforms, with conversions per pixel, post-click and post-view. Connect by pasting an API
  profile's email and secret key, then pick its accounts. Every Choozle campaign becomes an effort
  after its sync, on the Other channel for now.
- 418395b: Add the LinkedIn Ads connector: daily campaign spend, impressions and clicks per ad account, loaded
  into the same ad tables as Google Ads, Meta and TikTok, with website conversions and Lead Gen Form
  leads by type. Workspaces can add LinkedIn apps under Apps and connect ad accounts by signing in
  with LinkedIn or pasting a refresh token, then pick them from the account picker. Every LinkedIn
  campaign becomes an effort after its sync.
- 6dbf5c3: Add paid ad engagement (ADR 0023): video views, likes, comments, shares, follows and the
  platform's engagement total on each ad campaign day, from TikTok and LinkedIn, with cost per video
  view, cost per paid engagement and paid engagement rate. Each rate counts spend and impressions
  only on the rows that report its count. The upgrade fills history already synced from raw, with no
  new reads from the platforms.
- 03a030b: A plugin's `start(core)` runs when the web app and each worker start, with `core.reports` bound to that plugin: it lists the reports made from its templates and proposes their new versions, one workspace at a time.
- b861f6e: Migration 0047: a report can remember the host template it was made from and be locked to it. A locked report takes only name and starting-value changes on every save, publish, discard and restore, and `detachReport` ends that for good. Nothing sets these columns yet.
- 2cf30b2: `proposeReportDraft`, `listReportsFromTemplate` and `settleTemplateProposal` let a template's new version reach the reports made from it: an unlocked report keeps its draft until its people choose, a locked one follows the template. Nothing calls them yet.
- 67a5f7f: A report made from an unlocked template says when the template has a new version: Review changes lists what it would change, Use it puts it in the draft (keeping the report's starting values unless you choose the template's), and Keep mine leaves the draft. History names template updates and removed members.
- 254e896: Saved report templates are stored (migration 0046): a workspace's own pages and whole reports, each with a name and what it's for, behind row-level security. The builder and pickers use them in a following release.

  Upgrade: none. The migration adds an empty table.

- d646386: Saved reports have a draft and published versions (migration 0044). Saving changes the draft; **Publish** in the builder makes it the next version, and the report's page shows the published version with its number, or the draft marked "Draft, not published" before the first publish. Every save and publish is kept in the report's history. Existing reports are published as version 1, so readers see what they saw before.

  Upgrade: none. The migration publishes every existing report as version 1.

- bbdd92e: Sign-in limits now hold across several web replicas. Sign-in and sign-up attempts per address, failed sign-ins per account and confirmation emails count in a new `rate_limits` table, so two replicas behind a load balancer no longer give each visitor twice the allowance. The limits themselves are unchanged. Keys are stored as an HMAC made with `BACKCAST_AUTH_SECRET`, never as an address or email, and ended windows are deleted as new attempts arrive. Without a database the counts stay in memory, as before. A host plugin can count somewhere else with the new `rateLimiter` host service. Share link pages are still limited per process.

  Upgrade: a new migration, 0048, which the `migrate` step applies. Nothing else to do.

- 349b9f0: Optional warehouse data retention (ADR 0025). `BACKCAST_RAW_RETENTION_MONTHS` and `BACKCAST_WH_RETENTION_MONTHS` keep the current month and the months before it, 13 or more; unset keeps everything, as before. Once a day the worker drops whole monthly partitions past each limit, through a narrow function only the system role may run (migration 0043), logging each one, and syncs hold a shared lock so it never drops a month being written. Loads never write a month past the limit, and never clear a report month raw can no longer refill. `backcast retention --dry-run` lists what would be dropped and drops nothing. The web app and worker refuse a value under 13 months and warn when report data keeps fewer than 25.

### Patch Changes

- 854c3b5: A connection whose account the platform refuses to every login now says "The login no longer has access to this account." instead of "No login could reach the account. Sign in to the platform again." Signing in again never fixed it: the account's access does. When any of the logins needs signing in again, it still says so. The logins themselves stay working for their other accounts, as before.
- aedee74: An advisory lock's connection that ends is now logged as a warning instead of passing silently: an idle one (it's replaced on next use), and one that ends while the lock is held, which means the work it guards is no longer serialized.
- f8d9417: An idle database connection that Postgres ends, when it restarts or fails over or a proxy closes a quiet connection, no longer crashes web or the worker. It's logged as a warning, with its error code and never the connection string, and the next query opens a new connection.
- 6e6ed69: A Klaviyo connection's conversion metric can now be chosen. Owners and admins use **Conversion metric** on the connection to pick from the account's own metrics. Until now, an account without a "Placed Order" metric couldn't sync at all. Changing the metric reads the connection's history again. When such an account's sync is refused, its card links to the choice.

  Upgrade: none.

- 4317a6d: A Shopify sign-in whose non-expiring token Shopify won't exchange for an expiring one now keeps syncing with that token. The exchange is tried again a day later. Until now a refusal marked the store "Needs a login", even though its token still worked.
- 1f3b1e1: A Shopify sign-in from before expiring offline tokens is exchanged for an expiring pair on the next sync, when the workspace app is still in Settings. The merchant doesn't have to sign in again. Pasted tokens and a pasted app's client credentials are left as they are. Shopify rejects non-expiring tokens from public apps on 2027-04-01.
- 3109495: Until 2027-04-01, Connections and Health ask an owner or admin to reconnect a Shopify store whose sign-in still holds a non-expiring token that the next sync can't swap by itself: its app was removed, the connection is paused, or Shopify refused the swap. Signing in again keeps the connection and its history. A pasted token is left as it is.

  Upgrade: nothing to do. Stores whose app is still on the Apps page move to expiring tokens on their next sync; reconnect any store the note names before 1 April 2027.

- Updated dependencies [aa44345]
- Updated dependencies [c0f1c0d]
- Updated dependencies [b874c5b]
- Updated dependencies [f427b9b]
- Updated dependencies [b861f6e]
- Updated dependencies [67a5f7f]
- Updated dependencies [0605047]
- Updated dependencies [349b9f0]
  - @backcast/core@0.11.0
  - @backcast/reporting@0.11.0

## 0.10.0

### Minor Changes

- 95b4a4f: A Google Merchant Center connector (ADR 0022). It reads free listing and Shopping performance from the Merchant API, by day, marketing method and customer country, and per product with each product's catalogue attributes. New catalog metrics read free listings only, so they never double Google Ads' Shopping clicks: `listing_impressions`, `listing_clicks`, `listing_conversions`, `listing_conversion_value`, `listing_ctr` and `listing_conversion_rate`. Connect it by signing in through a Google client, or by pasting one. An advanced account lists its sub-accounts in its place. When the Google client's Cloud project isn't registered with the Merchant API yet, Backcast says so instead of asking you to sign in again. Migration 0041 adds `wh.merchant_products`, `wh.merchant_performance_daily` and `wh.merchant_product_daily`. See "Google Merchant Center" in the connector docs.
- 2991a2e: Add saved reports' storage and definition format (ADR 0019): the `reports` table (migration 0035)
  with RLS and its `system_all` policy, helpers that check a definition before saving it and refuse
  a save that lost a race, and in `@backcast/reporting` the versioned definition schema, the
  report's own controls (a date range, a comparison and filters on any dimension, each with a
  default and an interactive flag, and the URL parser that keeps only a viewer's picks for
  interactive ones), report date ranges, and the compiler that turns each module into query API
  requests. `@backcast/core` exports `MetricKey` and a browser-safe `@backcast/core/query` entry.
  Nothing in the app uses it yet.
- 5d6f9b8: Share links, groundwork: a `share_links` table (migration 0036) and the logic to make, copy, list, revoke and open a read-only link to a brand's monthly report or Overview. Links show shared targets only; a reader may change only the view's interactive controls (dates and comparison for these views). Nothing in the app makes or opens one yet.
- c15f87f: Add the TikTok Ads connector: daily campaign spend, impressions, clicks and conversions per
  advertiser, loaded into the same ad tables as Google Ads and Meta. Workspaces can add TikTok apps
  under Apps and connect advertisers by signing in with TikTok or pasting a token, then pick them
  from the account picker. Every TikTok campaign becomes an effort after its sync, and TikTok's
  website purchases can be chosen as the brand's purchases.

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

- Updated dependencies [0fb38fc]
- Updated dependencies [a466234]
- Updated dependencies [eb9a340]
- Updated dependencies [24ac8c3]
- Updated dependencies [2991a2e]
  - @backcast/core@0.10.0
  - @backcast/reporting@0.10.0

## 0.9.0

### Minor Changes

- aa69722: Two optional host services: `brandAllowance`, asked under a lock on the workspace before a brand is added, whose refusal shows its reason and link on the form; and `workspaceLinks`, which adds a host's links to the workspace's menu by role. A self-hosted install with no plugins works as before.
- dd72675: An optional `workspaceAccess` host service lets a hosted deployment make a workspace read only. Its pages and the read API keep working, changes are refused with the host's message, a banner shows it, and scheduled syncs pause. Members can still leave. `GET /api/auth/get-session` is now a documented contract for a host's own pages. A self-hosted install with no plugins works as before.

### Patch Changes

- 43c5eef: With workspace subdomains on, a new workspace can't take an address that mail, DNS or browsers look up on their own (`www`, `mail`, `smtp`, `imap`, `pop`, `mx`, `ns1`, `ns2`, `autodiscover`, `autoconfig`, `localhost`, `wpad`). The workspace subdomains guide now says to use a domain set aside for workspaces, since the session cookie reaches every host under it. The migration runner's exports and numbering are documented as stable for a host workspace's own migrations.
- aca2f66: `migrate up` now works on managed Postgres (Amazon RDS, Cloud SQL, Azure Database for PostgreSQL, Neon, Supabase), migrating as the admin user the service gives you. Self-hosting docs explain the steps.

  A database role permission changed. `backcast_system`, the role used for sign-in and for the few tasks that look across workspaces, no longer has `BYPASSRLS`. Instead, every table with Row Level Security has a `system_all` policy that lets that role, and only that role, see and write every row. Migration 0034 adds the policies first and removes the attribute after, in one transaction, so the role sees the same rows throughout. Where the migrating role can't change the attribute, it logs a notice and carries on; migrating down gives the attribute back where it can.

  Nothing is needed from you: run `migrate up` as usual. If one Postgres server holds several Backcast databases, upgrade them together, since roles are shared across the server.

- Updated dependencies [3885862]
  - @backcast/core@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [f465b38]
  - @backcast/core@0.8.0

## 0.7.0

### Minor Changes

- ab2e475: Backfill a range of days: owners and admins pick up to twelve months, through yesterday, on a connection or from Health, and the worker reads it again a month at a time on the connection's sync queue.
- c074482: A connected sheet's number columns load into the warehouse as custom metrics (`custom.<header>`), which the query API reads (ADR 0015, migration 0032).
- b087552: Adding a connection offers the workspace's saved logins for that platform first, under **Use a saved login**, so connecting another brand's account doesn't mean signing in or pasting credentials again. `listLogins` in `@backcast/db` lists a workspace's logins for one provider, without their credentials.

### Patch Changes

- Updated dependencies [c074482]
  - @backcast/core@0.7.0

## 0.6.0

### Minor Changes

- 3ef0344: The Apps page shows one card per platform (Google Ads, Meta, Shopify) with its apps as rows. Adding, editing and removing an app happen in a dialog. Editing renames an app, or replaces its secret after it was rotated on the platform; the client ID stays, since a different one is a different app. `@backcast/db` adds `updatePlatformApp`.
- 7db4851: Backcast now tells you when a connection goes down. When a login needs someone to sign in again, or a stream fails two syncs in a row, the brand's Overview and Connections pages show a banner naming it, and the workspace's owners and admins get one email; they get one more when it's syncing again. Each owner and admin can turn the emails off for themselves under **Notifications**. Without email set up, the worker logs each alert instead.
- ab222c2: Custom dimensions (ADR 0014) get their table and helpers: a brand's own fields, made of ordered if/then rules over its campaigns with a fallback, and workspace templates that brands inherit until they override them. Migration 0026 adds `custom_dimensions`. The rule shape is a Zod schema in `@backcast/core`, and the helpers refuse a field that reads one that's missing, turned off or itself. Nothing in the app uses them yet.
- 409ee1d: Google OAuth clients are workspace apps now, like Meta and Shopify apps: add any number under **Apps**, and connect Google Ads, GA4 and Search Console through any of them. The server's own Google client (`BACKCAST_GOOGLE_CLIENT_ID`) is still used for signing in to Backcast and is offered for connecting after the workspace's own clients, so nothing changes for installs that set it. Migration `0025_google_clients` allows the new kind.

  Google Ads no longer asks for a developer token. Google retired them on September 9, 2026: API access belongs to the OAuth client's Cloud project, and the API ignores the header. The connector sends a token only for older logins that have one, the paste form drops the field, and the Apps page no longer offers developer tokens (any already added stay stored, unused).

- 4927ea3: Plugins can now register with the core. `@backcast/plugin-api` exports `definePlugin` and the first host services, both optional: a master keyring in place of `BACKCAST_MASTER_KEY`, and a sign-up policy in place of "first person, then invited". The web app and the worker read their plugins from the new `@backcast/plugins` package, which is empty in the core, and refuse to start if two plugins set the same service. A self-hosted install has no plugins and behaves as before.
- 7e6e3e7: Owners and admins choose which conversion actions count as a brand's purchases, on its **Conversions** tab. Attributed orders, revenue, ROAS and cost per order then count only those actions everywhere they're read: reports, targets and the API. The page warns when the choice would count the same purchases twice, for example Meta's pixel purchases beside its deduplicated total, a custom conversion beside the event it's built on, or two Google Ads purchase actions on one account. A query that adds up attributed purchases from more than one ad platform carries a new `attribution_overlap` warning.
- 6a350a1: Removing a connection is now quick, however much data it synced. The connection leaves the page, every report and every sync at once, with its efforts settled and its logins deleted as before; the worker deletes its data in the background, a month at a time, and retries until it's done. Connecting the same account again waits until that has finished.
- 0688124: Owners and admins can remove a connection from a brand's **Connections** page. After a confirmation, it deletes the connection, all the data it synced and its sync history, and the efforts found only in that account that are still as discovery left them. By default it also deletes the logins no other connection uses, with their saved credentials; untick the box to keep them. To stop syncing but keep the data, turn off **Load new data** instead.
- 1cc8b53: A new **Health** page in the workspace's menu lists every connection across all brands, with its state, when it last synced, the day it's complete through and why its last sync failed. Filter it to **Failing** or **Needs a login**; owners and admins can **Sync now** and pause or resume loading from it, and anyone can open the connection on its brand's page. The brand's **Connections** page shows the last error too. Backcast stores only the kind of failure (migration 0031), never the platform's message, which can quote account data.

### Patch Changes

- Updated dependencies [7db4851]
- Updated dependencies [0b7f4bf]
- Updated dependencies [ab222c2]
- Updated dependencies [15213da]
- Updated dependencies [7e6e3e7]
- Updated dependencies [3d3d8c1]
  - @backcast/core@0.6.0

## 0.5.0

### Minor Changes

- 25934c4: Shopify shop/redact requests can no longer be lost to a restart. The webhook saves the request before it answers Shopify (and answers with an error, so Shopify retries, if it can't), and the worker carries it out as a `shopify.redact` job, retried with backoff. When Shopify can't say whether a token is revoked (an outage), the job tries again for up to a day before leaving that login for review. A `shopify.redact_sweep` job every 15 minutes sends any request not yet done again, however old, and logs at error level those still not done after a day. Each request records whether everything was erased or something was kept for a person to review.

  Migration `0023_shopify_redactions` adds `shopify_redactions`, with row level security. `@backcast/db` adds `recordShopRedaction`, `shopRedaction`, `finishShopRedaction`, `createShopRedactQueue`, `sendShopRedaction` and `SystemDatabase.pendingShopRedactions`. The sweep needs `DATABASE_SYSTEM_URL` on the worker; the job itself runs without it.

- 217cfd1: Backcast can send email, through any SMTP service (Mailgun, Amazon SES, Postmark, SendGrid, Resend, Microsoft 365 or your own server). Set `BACKCAST_SMTP_URL` (such as `smtp://user:password@smtp.example.com:587`) and `BACKCAST_EMAIL_FROM`. With it, **Send invitation** emails the invited person their link; the link is still shown once in case the email doesn't arrive. Without it, invitations work as before, with a link to send yourself.

  An `smtp://` connection must upgrade with STARTTLS before logging in (except to a server on the same machine). Each workspace can email up to 20 invitations an hour, each person 30 across workspaces, and the install 100 (`BACKCAST_INVITE_EMAILS_PER_HOUR`); past that, invitations still work with a link to send yourself. `@backcast/db` adds `invitationsSince` and `SystemDatabase.invitationsSince`.

  Migration `0021_invitation_emails` adds `invitations.emailed_at` and `emailed_by` (no foreign key, so leaving a workspace keeps someone's count): the caps count invitations actually emailed, so link-only invitations and failed sends use none of them. `@backcast/db` adds `setInvitationEmailed`.

- e37e448: Invite your team. Each workspace has a Members page. Owners and admins invite someone by email as a member or admin and get a link to send them, shown once, working for 7 days, once, and only for that address. The invitation page lets them create an account, or sign in, and join. Owners change roles; owners remove anyone, admins remove members, and anyone can leave, but a workspace always keeps an owner. Sign-up is open to the first account and to addresses with an open invitation. Migration 0020 adds `invitations` (only a hash of each token is stored) and lets members of a workspace see each other's name and email there. `@backcast/db` adds `listMembers`, `setMemberRole`, `removeMember`, `createInvitation`, `listInvitations` and `revokeInvitation`, and the system database's `invitationByToken` and `acceptInvitation`. The UI kit gains a `members` icon.
- e4d8bac: Shopify's three privacy webhooks, at `/api/shopify/webhooks`. Each is checked against the Shopify app's secret. `customers/data_request` and `customers/redact` are acknowledged: Backcast never loads a Shopify customer's details, so there's nothing to return or erase. `shop/redact`, which Shopify sends 48 hours after a store uninstalls the app, answers at once, then in every workspace deletes the Shopify logins that store granted this app before uninstalling, and the connections they serve, with all the data loaded from them. A connection made by pasting the store's own custom-app token stays: signing in now records the app's client id with the login, and a pasted token is marked as pasted. Logins it can't judge (granted to a different app, made after the uninstall, or with a token Shopify doesn't plainly refuse) are kept and logged for a person to check. Every request is logged on arrival, and an erasure that skips anything logs an error asking for a check by hand. `@backcast/db` adds `shopifyLoginsFor`, `judgeShopifyLogins`, `eraseShopifyLogins`, `SHOP_DOMAIN`, `PASTED_SHOPIFY_APP`, `credentialsContext` and the system database's `workspaceIds`.
- aa1bdc0: Each workspace adds its own platform apps under **Apps** in the menu: Shopify apps, Meta apps and Google Ads developer tokens, any number of each. One app can serve every brand, or each brand can have its own; when a platform has more than one, **Add a connection** asks which to sign in through. Google Ads signs in with the server's Google client under the developer token picked, so an agency whose brands sit under several manager accounts adds a token for each. Secrets are sealed with the workspace's key and never shown again.

  **Breaking for self-hosters:** `BACKCAST_META_APP_ID`, `BACKCAST_META_APP_SECRET`, `BACKCAST_SHOPIFY_CLIENT_ID`, `BACKCAST_SHOPIFY_CLIENT_SECRET` and `BACKCAST_GOOGLE_ADS_DEVELOPER_TOKEN` are no longer read. Add them under **Apps** instead. Logins already made keep working. Each Shopify app's privacy webhooks now go to the address its card shows, `/api/shopify/webhooks/<workspace>/<app>`; `/api/shopify/webhooks` is gone, so update the app's compliance webhooks URL. Only the Google OAuth client stays in the environment. Add each Shopify app to one workspace only: its privacy webhooks now erase only in the workspace whose address Shopify calls. On an install where the old environment app served several workspaces, logins made through it in the other workspaces are no longer erased automatically when a store uninstalls; reconnect those stores through the workspace's own app, or remove them under **Connections** when asked.

  Migration `0022_platform_apps` adds `platform_apps`, with row level security. `@backcast/db` adds `addPlatformApp`, `listPlatformApps`, `openPlatformApp` and `removePlatformApp`.

### Patch Changes

- @backcast/core@0.5.0

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- cca33f5: Each brand is an online store, a lead generation business, or both, chosen when it's added and changeable on its new Settings page. The Overview starts from the tiles that fit: revenue and orders for a store, leads and cost per lead for lead generation, and both for both. Migration 0018 adds `brands.business_type`; existing brands stay online stores.
- bd9baba: The server side of connecting an account (ADR 0010). `lib/connect.ts` in the web app checks pasted credentials with the platform through the connector, saves them sealed as a login (reusing the login when the same one is added again), lists the accounts a login reaches, and connects the one picked after `describeAccount` and `check`. `@backcast/db` adds `Vault.fingerprint` (a keyed hash for logins that name no one), `saveConnection` and `getLogin`.
- bd9baba: Add a brand's Connections page, linked from its Overview: each connection's platform, account, time zone and currency, how each stream is syncing, and whether a login can reach it. Owners and admins can turn loading (`enabled`) and reporting (`in_reports`) on and off; members see the settings. `listBrandConnections` and `setConnectionSwitches` in `@backcast/db` read and change them inside the workspace.
- 31fe64a: Create workspaces and add brands from the app. "Create a workspace" (name and address) makes the creator its owner; "Add a brand" (name, reporting time zone from the IANA list, reporting currency as ISO 4217) is for owners and admins. `@backcast/db` adds `createWorkspace`, which inserts the workspace and its owner's membership in one transaction and throws `SlugTakenError` for an address in use, and `createBrand`, which runs inside the workspace's transaction under RLS.
- bd9baba: After each sync, every paid campaign, email campaign and flow with data on a connection in reports becomes an effort: live, unassigned to an engagement, and linked to its object (ADR 0011). Its name follows the platform's and its dates follow the data until a person edits them; an object that has had no data for a week gets an end date. Klaviyo sends take their own channel (email, SMS or push). Archived efforts keep their links, so their campaigns never come back. Each effort link keeps its object's first and last day of data (migration 0015), so an effort linked to campaigns on several connections takes its dates from all of them.
- bd9baba: Tables for engagements, efforts, effort links, targets and target versions (ADR 0011), with row level security, plus `target_visibility` on API keys. An effort belongs to a brand and may have no engagement; its links, its engagement and its targets must all be the same brand's. An effort with links can only be archived. A target sits on exactly one engagement or effort and is internal unless shared.
- 16394ba: Each brand chooses which Google Analytics key events count as its leads, on its Settings page: tick the ones its GA4 reported in the last 90 days, or type names it hasn't reported yet. Leads, and cost per lead, are then the sum of those key events everywhere (ADR 0013, amending 0009). With none chosen, leads still has no source and says so. Migration 0019 adds `brands.lead_events`; `listKeyEvents` lists the key events a brand's GA4 reported.
- bd9baba: Query logs (ADR 0004): each query made with a valid API key records its key, brand, metric keys, optional fields set, granularity, days, status, error code, row count and duration in `query_logs`, never the values asked for or answered. A daily worker job deletes rows older than 30 days. A log write that fails is reported and never changes the answer.
- bd9baba: `POST /v1/query` takes `targets: true` and returns the targets set for the asked metrics on the brand's engagements and efforts that run during the asked days, with every value in force then. What an API key may see is fixed when it's made: shared targets only by default, so its answers never carry internal ones; a key made for internal use also gets internal targets (ADR 0011).
- bd9baba: Fix the first-account race: two sign-ups at the same moment could both pass the "only the first person" check and both become owners of the install. Sign-ups now run one at a time under a Postgres advisory lock, held on one connection from before the check until the user is inserted, across every web process. `@backcast/db` adds `advisoryLock` and `SIGN_UP_LOCK_KEY`; `createAuth` returns `serializeSignUp`, and a sign-up outside it is refused.
- bd9baba: Add **Sync now** to each connection on a brand's Connections page, for owners and admins. It queues the same job the dispatcher does, through the new `queueSync` in `@backcast/db` (which the dispatcher now uses too), so a connection is never queued twice or synced twice at once. `createSyncQueue` holds the sync queue's options in one place for the worker and the web app, and `listBrandConnections` now counts `logins.ready`: working logins not backing off.

### Patch Changes

- Updated dependencies [31fe64a]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
  - @backcast/core@0.4.0

## 0.3.0

### Minor Changes

- d44e9bd: Add query API keys (`api_keys`, ADR 0004). A key reads `bck_<key id>_<secret>`. Only a SHA-256 of the secret is stored, and the whole key is shown once when it's made. `createApiKey`, `listApiKeys` and `revokeApiKey` work inside a workspace. `systemDatabase.authenticateApiKey` turns a presented key into its workspace and client scope, comparing in constant time, and records when each key was last used.
- ec9611e: Record the newest reporting day each stream's syncs have made complete (`sync_state.complete_through`, migration 0013). A clean run sets it to the day before it started, less the source's reporting lag, once it has read up to that day. It never moves back.
- f87924a: Add the vault-backed credential store: `putCredentials` seals a connection's credentials, and `credentialStore` implements the SDK's `CredentialStore`, reading, refreshing and saving under one lock per connection.
- da28ae6: Daily FX reference rates: the worker fetches the ECB's euro rates after they're published (and at start if they're behind) and writes one row per currency per calendar day to `wh.fx_rates`, carrying the last rate over weekends and holidays for up to a week. The first run fills history from 2015. The request carries nothing about the deployment. Set `BACKCAST_FX=off` for a server without internet access or one that loads its own rates. Needs `DATABASE_SYSTEM_URL`, which compose and the quick start already pass.
- d1b1129: Declare every job with `defineJob`: payloads may hold only uuids, dates and fixed values, and the job queue refuses undeclared queues and any payload that doesn't match, whichever pg-boss method sends it. pg-boss is pinned to an exact version so schema upgrades are deliberate.
- 4876984: Add the `logins`, `login_credentials` and `connection_logins` tables (ADR 0010): a login is one authorization with a platform, owned by the workspace, and links to any number of connections of its provider, in priority order, with per-link failures and backoff. Nothing uses them yet; the credential store moves onto them next.
- e43460f: Dispatch connector syncs fairly: a scheduled `sync.dispatch` job finds due connections across workspaces as the system role, most overdue first and a few per workspace, and queues one `sync.connection` job each. A workspace runs at most two syncs at once across all workers. The worker now needs `DATABASE_SYSTEM_URL` once any connector is registered; compose and the quick start pass it.
- f6ce5f9: Syncs run through logins (ADR 0010). Credentials live on logins: `connection_credentials` is gone, the credential store reads `login_credentials` under one lock per login, and new helpers add a login (`saveLogin`), link it to a connection (`linkLogin`) and record how a login or link fared. A sync tries the connection's logins in priority order. A dead login is marked `reauth_required` for every connection it serves; a login that can't reach the account, or whose own quota is spent, backs off on that link; either way the next login reads the same stream. The dispatcher queues a connection only when one of its logins can serve it now.
- b971654: Add the workspace and client lists. Home lists the workspaces you belong to and opens the only one directly; a workspace page lists its clients with their reporting currency and time zone. A workspace you don't belong to is a 404. With `BACKCAST_DEMO=on`, someone with no workspaces can open the demo workspace. `@backcast/db` adds `workspacesForUser`, `withMember` (runs inside a workspace only after checking membership in the same transaction), `listClients`, `getClient`, `workspaceExists` and `addMember`. `@backcast/demo` exports `DEMO_WORKSPACE` alone from `@backcast/demo/workspace`.

### Patch Changes

- 61adaa6: The migrations folder's path no longer looks like an import, so bundlers (the web app's `next build`) don't try to resolve it.
- 37f18af: Connector SDK changes for logins (ADR 0010): the credential store and its refresh lock are keyed by login, and contexts carry `loginId`. A new `AccessDeniedError` says a login works but can't reach this account, and `ReauthRequiredError` now means only that the login itself is dead. `QuotaExhaustedError` says whether the login's or the account's quota ran out. An optional `identityKey` hook (checked by `loginIdentity`) names the person the credentials belong to. Until the logins table lands, the worker uses each connection as its own login.
- Updated dependencies [fa4a754]
- Updated dependencies [e50eb96]
- Updated dependencies [61adaa6]
- Updated dependencies [f24f2d8]
  - @backcast/core@0.3.0

## 0.2.0

### Minor Changes

- fb43ca4: Add `connections` (one platform account per client, with account zone and currency and separate `enabled` and `in_reports` flags), `connection_credentials` (sealed, read only by the worker) and `sync_state` (per connection and stream), all under row level security.
- 72b5934: Add the `raw` warehouse schema: `raw.records`, partitioned by month, holding each connector row as landed for rebuilding `wh`, plus `ensure_month_partitions` for creating partitions safely.
- 3d5b631: Add the `wh` warehouse schema with ad campaign facts (`wh.ad_campaign_daily`), the conversion action breakdown (`wh.ad_conversion_action_daily`), campaign and conversion action names (`wh.ad_campaigns`, `wh.ad_conversion_actions`) and shared daily exchange rates (`wh.fx_rates`).
- 17f2f1b: Add Shopify's sales model to the warehouse: `wh.shopify_sales` (one row per sale line, so returns land on the day they happen) and `wh.shopify_orders` (one row per order, with only a hashed customer key), both bucketed into the client's reporting zone and restated by order.
- 103cb2d: Add warehouse tables for GA4 sessions and key events, Search Console by device and by query, and Klaviyo campaign and flow sends by channel, with tenant isolation and checks on every count.
- b15c921: Install pg-boss's jobs schema in the migrate step and start the job runner in the worker (ADR 0008). The app roles get row rights only; the worker fails at boot if migrate hasn't run.

### Patch Changes

- 21b5eb9: Accept every tz database name in time zone columns (GMT, EST5EDT, Etc/GMT+5) while still rejecting UTC offsets, and check workspace and client zones too.
- 260fdc5: Add the warehouse's raw destination: connector syncs land in `raw.records` by delete-and-insert, by date window or by group, with partitions created first and rows the warehouse refuses reported as contract violations. `@backcast/db/testing` exposes the migrated test database helper to other packages.
- @backcast/core@0.2.0

## 0.1.0

### Minor Changes

- c400222: Sign-in with email and password through Better Auth. The first person on an install can sign up; later people join by invitation. Self-hosters must set BACKCAST_AUTH_SECRET (see docker/.env.example).
- 0cdb166: Encrypt saved credentials with a data key per workspace, wrapped by BACKCAST_MASTER_KEY, and scrub credentials from logs. Self-hosters must set BACKCAST_MASTER_KEY (see docker/.env.example).
- 8f31b71: Add `TenantDatabase` with `withWorkspace` and `withUser`, the RLS-scoped way to reach tenant data, and `postgresError` to unwrap Drizzle errors.
- 966e7f8: Ship one Docker image that runs as web, worker or migrate, and a Docker Compose stack for self-hosting with Caddy, Postgres 16 and nightly backups.
- 4535c7e: Add workspaces, users, memberships and clients with row level security, a SQL migrator with up and down migrations, and `ensureRoles` for the app and system database roles.

### Patch Changes

- Updated dependencies [0cdb166]
- Updated dependencies [95c8bdd]
- Updated dependencies [9dcf9b1]
  - @backcast/core@0.1.0
