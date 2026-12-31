# @backcast/worker

## 0.24.0

### Patch Changes

- Updated dependencies [6438b98]
- Updated dependencies [649e5c1]
- Updated dependencies [43c7476]
- Updated dependencies [2402471]
- Updated dependencies [9834cbf]
  - @backcast/report-run@0.24.0
  - @backcast/plugin-api@0.24.0
  - @backcast/db@0.24.0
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

## 0.23.0

### Minor Changes

- e375ad7: Plugins can ask for a written summary of a published report (`core.ai.summarize`), with the workspace's own model and limits. It's always a draft: every number is checked against a fresh run of the report, and those that don't trace come back named for whoever approves it. Run `backcast migrate` (0124). The worker calls the model too, so set `BACKCAST_AI_EGRESS_ALLOW` there as on the web app (Compose and the quick start already do); it won't start on an entry it can't read.

### Patch Changes

- 2d78388: A plugin can read many brands at once. `core.query.run` gives one answer per brand the member named
  can see, in one currency if asked, with each ratio's parts and whether a metric may be totaled.
  `core.goals.progress` gives each brand's targets with the pace its own page shows.
- 0c65fc2: A host's plugin can serve a workspace on a domain of its own (CR-27, ADR 0063). `customHost` says
  whose domain a host is: it then opens that workspace's share links and no other's, and its pages.
  `customOrigin` puts the workspace's share links, invitations, connection alerts and the links in a
  plugin's email on the domain, and an unsubscribe link in it opens there. With no plugin, or for a host
  no plugin knows, nothing changes.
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
- e2dad9c: Plugins can email people outside a workspace: up to 20 addresses at a time, in a brand's logo and accent, with a sender's name, a reply address and one PDF. Every copy has its own unsubscribe link, sends are limited per address, workspace and install, and the core keeps no address.
- 98c3da3: Plugins can read a published report's values as plain data with `core.reports.run`: every page's modules with their titles, metrics, rows, comparisons and changes, as a share link's reader sees them.
- 085fdbf: Plugins can list a workspace's published reports (`core.reports.published`) and make and revoke share links to them (`core.shareLinks`). A plugin's link shows on the report's page with the plugin's name, where owners and admins copy or revoke it like any other. Run `backcast migrate` (0120).
- 26ae5ec: A host can say how many syncs a workspace may run at once. The new optional `syncConcurrency` host
  service answers a whole number from 1 to 10, for scheduled syncs and for the syncs and backfills
  people start. The number is cut to three for each running worker, so one workspace leaves a slot for
  others. With no plugin, or when the service fails, it's two, as before.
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
- Updated dependencies [6b575a9]
- Updated dependencies [25c5278]
- Updated dependencies [cad34a6]
  - @backcast/db@0.23.0
  - @backcast/plugin-api@0.23.0
  - @backcast/semantic@0.23.0
  - @backcast/connector-csv@0.23.0
  - @backcast/connector-ga4@0.23.0
  - @backcast/connector-gsc@0.23.0
  - @backcast/connector-klaviyo@0.23.0
  - @backcast/connector-merchant-center@0.23.0
  - @backcast/connector-shopify@0.23.0
  - @backcast/core@0.23.0
  - @backcast/report-run@0.23.0
  - @backcast/ai@0.23.0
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

### Patch Changes

- b6deed7: Retire an old master key after a rotation: `backcast rewrap-keys` (`docker compose run --rm worker rewrap-keys`) re-wraps every workspace data key with the current `BACKCAST_MASTER_KEY`, after which the old key can come off `BACKCAST_MASTER_KEY_PREVIOUS`. The worker warns at startup while any data key is still wrapped by an earlier key.
- bae0c6b: Scrub invitation tokens from logs, and scrub sync errors before they are stored and shown on the Health page.
- Updated dependencies [cd005b4]
- Updated dependencies [4b5f8ef]
- Updated dependencies [3987cfc]
- Updated dependencies [032f73d]
- Updated dependencies [b6deed7]
- Updated dependencies [1233dfb]
- Updated dependencies [bae0c6b]
- Updated dependencies [c02e2d0]
- Updated dependencies [8e8d5b8]
  - @backcast/connectors-sdk@0.22.0
  - @backcast/connector-amazon-ads@0.22.0
  - @backcast/db@0.22.0
  - @backcast/core@0.22.0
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
  - @backcast/plugins@0.22.0

## 0.21.0

### Minor Changes

- 955330a: Connect Attentive, in beta (issue #330, ADR 0055). Paste the brand's SFTP host, username, and password or private key (and, optionally, the server's host key fingerprint) under **Add a connection**; the login's one account is listed to pick, and the connection counts the brand's reporting days and takes its reporting currency. The worker syncs it about every 6 hours. Integrations lists Attentive as a connector, no longer **No API yet**; Postscript stays **No API yet**, linking #331. The docs' connector table marks Attentive Beta, and ADR 0055 records what was built.

  Upgrade: none.

- bd5c8f5: New Impact.com connector package (ADR 0056, issue #336): a brand's affiliate actions, counted per brand day by partner, state (pending, approved or reversed) and currency, with the sale amounts and commissions summed exactly. It connects with an API token's account SID and auth token, reads every program's actions by event date in ranges Impact accepts, backfills just under three years, and re-reads 90 days so approvals and reversals move each sale to its new state on its own day. No order id, customer, IP address or promo code is kept. No clicks yet: Impact documents no clicks-by-partner-by-day report that can be checked without an account. The worker syncs it.

  Upgrade: none.

- 97ddd63: Mailchimp becomes a third email source (ADR 0026, amended at build). Its campaigns load into the email campaign tables as `send_channel` `email`, one row per campaign on the brand day it was sent, so every email input and rate has a Mailchimp source, `delivered@mailchimp`, `open_rate@mailchimp` and so on, never added to Klaviyo's or HubSpot's. **Email conversions** and **Email conversion value** gain Mailchimp as a source too, from the orders a connected store attributes to a campaign; an account with no store leaves them unknown. Each Mailchimp campaign becomes an email campaign effort. The worker syncs Mailchimp, and the generated email metric docs list it.

  Upgrade: none.

- 96a4338: Omnisend becomes an email source (issue #339, ADR 0026 amended at build). The worker syncs Omnisend connections, and their campaigns and automations land in the email tables as campaigns and flows, by email, SMS and push. Every email metric and rate has an Omnisend source (`delivered@omnisend`, `open_rate@omnisend` and so on), never added into Klaviyo's or HubSpot's, and Omnisend's attributed orders and revenue are its `email_conversions@omnisend` and `email_conversion_value@omnisend`. Each campaign and automation with data becomes an effort.

  Upgrade: none.

- c110064: Connect Yotpo, in beta (ADR 0047, #344): with the store's ID (app key) and API secret, pasted once and sealed like every credential. The connection takes the brand's reporting time zone, so reviews count on the brand's days. The worker syncs it; Integrations gains a Yotpo row for its saved logins, and the docs' connector table lists it.

  Upgrade: none.

- 30b88a9: Skio as its own subscriptions source (ADR 0057, issue #350). The worker syncs Skio, and its subscription lines land in `wh.subscriptions`, `wh.subscription_products` and `wh.subscription_snapshot` beside Recharge's, never added to them: new, canceled and active subscriptions, churn and their breakdowns now answer `@skio`. Skio writes no charges, so subscription charges, revenue and refunds stay Recharge's alone. Migration 0115 adds `paused` to `wh.subscriptions.status`: a paused subscription is neither active nor canceled, so a pause is never churn.

  Upgrade: migration 0115 runs on its own. Its down deletes paused subscriptions, which a Skio backfill reads back.

### Patch Changes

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
  - @backcast/core@0.21.0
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
  - @backcast/demo@0.21.0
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

## 0.20.0

### Minor Changes

- 78ed410: New CallRail connector package (ADR 0049): a company's inbound calls and form submissions, counted per brand day by tracking number, source, medium and campaign (and form name), with how many were answered, went to voicemail, came from first-time callers, were marked good lead or not a lead, and the values your team set. It connects with a CallRail user's API key, checks on every run that the key still sees the connection's company, backfills CallRail's 25 months, and re-reads 60 days so later scoring is counted. No caller's number, name, recording or form field is kept, and outbound calls are left out. The worker syncs it.

  Upgrade: none.

- 9b183a0: New HTTP request connector, in beta (ADR 0027): daily numbers from a JSON API a team configures itself, without code. A login holds named secrets and the one origin they may go to; the connection's request (method, URL, headers, query, a JSON or form body, the date range in the API's format, days per request, pagination by page, offset, cursor or next URL, and where the records are) refers to them as `{{secret.<name>}}`, so members who see the connection never see a secret. Bearer, Basic, API key and OAuth2 client credentials logins are offered as presets. Every request goes through the egress guard, follows same-origin redirects on GET only, and is bounded in size, pages, requests and time; secrets are redacted from logs, errors, test results and the rows a sync lands.

  An HTTP request connection's metric fields land in `wh.custom_daily` as `custom.` metrics named after their labels, as a sheet's or CSV file's columns do.

  In the app, **Add a connection** offers **HTTP request**: a login form for the API's origin and secrets, then a wizard to build the request, test it (one request, first page, 20 tests a minute per workspace), map its fields with optional labels, see the rows and `custom.` keys they make, and connect. `BACKCAST_EGRESS_ALLOW` opens addresses on your own network to it as to CSV links.

  Upgrade: none.

- 1a77f76: Organic TikTok and Pinterest land in the organic social tables and the metric catalog (ADR 0050), each by its own source key, `@tiktok` and `@pinterest`, never added to TikTok Ads' or Pinterest Ads'. The worker syncs both.

  - New metric **Social outbound clicks** (`social_outbound_clicks`): clicks off the platform to a link the account set, a Pin's destination or a TikTok bio link.
  - TikTok answers social video views (labeled "organic and paid", as TikTok counts them), likes, comments, shares, engagements, outbound clicks (bio link clicks), reach, new followers, followers lost, net followers, followers and posts published.
  - Pinterest answers social impressions, social clicks (Pin clicks), outbound clicks, saves, its own engagements and followers. It has no social engagements or engagement rate rather than an undercount: build Pinterest's own rate as a custom metric of its engagements over its impressions.

  Upgrade: none.

- 4f3f0ef: Connect Okendo and Judge.me, both in beta (ADR 0047): Okendo with the store's Okendo User ID and Merchant API key, Judge.me with the shop's domain and private API token, each pasted once and sealed like every credential. Each connection takes the brand's reporting time zone, so reviews count on the brand's days. The worker syncs both; Integrations gains an Okendo and a Judge.me row for their saved logins, and the docs' connector table lists them.

  Upgrade: none.

- ce96a1d: Semrush can be connected, in beta (ADR 0022): paste your own Semrush API key (a Business plan with API units), pick a project's domain or type one, and the worker syncs its monthly figures, backlinks and Position Tracking rankings. The account picker says what reading costs in API units before anything is saved. Each Semrush connection has **SEO settings** for its market (the Semrush database) and the brand's competitors, up to 10 domains saved on the brand and read by every SEO connection of it, with an estimate of the units it spends a week and once for history. A key without API access or units is refused when connecting, saying which; a domain with no Position Tracking campaign says so on the connection while its other figures keep syncing. The demo brand gains Semrush data, with two competitors.

  Upgrade: none.

### Patch Changes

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
  - @backcast/core@0.20.0
  - @backcast/db@0.20.0
  - @backcast/warehouse@0.20.0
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

## 0.19.0

### Minor Changes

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

- a00eb29: New LinkedIn Pages connector, in beta (ADR 0022): a company page's organic impressions, clicks, reactions, comments, shares, net and paid follower gains and follower count by day, with the posts it published, from LinkedIn's Community Management API. It signs in through a LinkedIn app of its own, since LinkedIn allows that product only alone on an app; LinkedIn Ads' app and logins keep working. Until a LinkedIn Pages login works, the connection form and the LinkedIn row on Integrations say the app needs the Community Management API, and a sign-in through an app without it says so. A scope removed later stops only the streams that need it and asks for a fresh sign-in. **Social impressions**, **Social clicks**, **Paid followers gained** and **Social engagement rate** now answer for LinkedIn Pages, and **Social comments**, **Social shares** and **Social engagements** gain it as a source.

  Upgrade: none.

- 85a4e65: New MNTN connector, in beta: streaming TV (CTV) spend, impressions, First Touch conversions and their value, view-through conversions and video plays to 25%, 50%, 75% and 100%, per campaign and day, from an advertiser's pasted Reporting API key. Clicks are read only when MNTN offers them to the advertiser and are otherwise unknown, never 0; clicks and the click rates aren't offered for MNTN until a real account shows what its clicks count (ADR 0051).

  Upgrade: none.

- 1b85b5b: A plugin can refuse a session that can make changes just before it starts, with the new `allowOperateAsWrite` host service (cloud request CR-23). The core asks it after recording the session, so a plugin that ends running sessions when an owner turns changes off can't miss one.
- 44c3fd2: Plugins can send email through the install's own email setup with `core.mail.send` (cloud request CR-22): to a workspace's owners, its members or one member, in the core's layout, within hourly limits per kind, with every send recorded and listed by `core.mail.sent`.
- dd29922: New Recharge connector, in beta (ADR 0048): a subscription store's subscriptions, the charges that took money and a daily count of active subscriptions, from a pasted API token with read access only. Recharge is its own source and never adds into Shopify's revenue or orders. No customer data is read: no ids, names, emails, addresses or the customer's own cancellation comments.

  New metrics, each asked for as Recharge's own (`@recharge`): new, canceled and active subscriptions, subscription charges, subscription revenue (after discounts and refunds, before tax and shipping), subscription refunds and the subscription churn rate. Active subscriptions and churn start the day the store is connected, from the daily count: Recharge keeps no history of them. Churn divides a period's cancellations by the active count the day before it starts, and is empty with a `no_snapshot` warning when there's none. New breakdowns: `subscription.product`, `subscription.variant`, `subscription.interval`, `subscription.is_prepaid`, `subscription.cancellation_reason` and `subscription.charge_type`.

  A Recharge token can be made to expire. Its date is kept with the login, and the connection shows it, with a warning in the last week, so a new token can be pasted in time; an expired one asks for a new login.

  A custom metric that adds Recharge's subscription revenue to Shopify's revenue or gross sales counts the same orders' money twice: it now carries a `same_orders_overlap` warning, in the builder as it's built and wherever it's read, and can still be saved. Fields offers a **Revenue per charge (Recharge)** template.

  The warehouse gains `wh.subscriptions` and `wh.subscription_charges` as records, the products they name in `wh.subscription_products`, and `wh.subscription_snapshot` for the daily count. Subscriptions are kept whole under retention, as CRM deals are.

  Upgrade: none.

### Patch Changes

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
  - @backcast/warehouse@0.19.0
  - @backcast/core@0.19.0
  - @backcast/connector-meta-ads@0.19.0
  - @backcast/connector-facebook-pages@0.19.0
  - @backcast/connector-instagram@0.19.0
  - @backcast/connector-linkedin-pages@0.19.0
  - @backcast/connector-linkedin-ads@0.19.0
  - @backcast/connector-mntn@0.19.0
  - @backcast/goals@0.19.0
  - @backcast/plugin-api@0.19.0
  - @backcast/connector-recharge@0.19.0
  - @backcast/connector-google-ads@0.19.0
  - @backcast/connector-tiktok-ads@0.19.0
  - @backcast/demo@0.19.0
  - @backcast/connector-ga4@0.19.0
  - @backcast/connector-gsc@0.19.0
  - @backcast/connector-hubspot@0.19.0
  - @backcast/connector-klaviyo@0.19.0
  - @backcast/connector-merchant-center@0.19.0
  - @backcast/connector-youtube@0.19.0
  - @backcast/plugins@0.19.0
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

- 245dba7: HubSpot deals deleted permanently, or while syncing was off, now leave Backcast (ADR 0041). Once a week, after a clean sync, the worker lists every deal HubSpot still has and removes the ones it no longer has from raw and wh. A pass that would remove more than a tenth of the deals (and more than 10) removes none. It's logged, and the reason is kept on the stream's sync state. The SDK adds `runLiveIds`, which stages the listing in batches of 5,000 and removes nothing when the listing fails or stops.

  Upgrade: none.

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

- 3e0ffbc: Storage for the assistant's drafts (ADR 0037): migration 0094 adds `ai_drafts`, where a draft is its person's alone until they accept it, and the daily sweep expires open drafts after 14 days and deletes expired and discarded ones 30 days later. Nothing makes drafts yet.

  Upgrade: none. The migration runs on start.

- d09f22e: The second step of restating a record stream against its live ids (ADR 0041): the SDK's `Destination` gains `beginLiveIds`, `stageLiveIds`, `reconcileLiveIds` and `abandonLiveIds`. The warehouse stages a listing in `raw.live_ids` a batch at a time, then compares it with the groups raw and the stream's wh table hold, deleting the missing ones from both in one transaction or holding the pass. A group landed after the listing started is never deleted. The worker's destination and the SDK's `MemoryDestination` implement them too. Nothing lists yet.

  Upgrade: none.

- 751282a: The first step of restating a record stream against its live ids (ADR 0041): a stream with `restateBy` may declare `liveIds` (how often, and an async listing of every group id the platform still has). The SDK adds `liveIdsDue` and `checkLiveIds` (the hold on a pass that would delete too much), and `StreamState` keeps when the last listing finished and started. Migration 0102 adds the staging tables `raw.live_id_listings` and `raw.live_ids` behind RLS, and three columns on `sync_state`. Nothing lists yet.

  Upgrade: none. The migration runs on start.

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
  - @backcast/warehouse@0.18.0
  - @backcast/db@0.18.0
  - @backcast/goals@0.18.0
  - @backcast/core@0.18.0
  - @backcast/connector-amazon-ads@0.18.0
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
  - @backcast/plugin-api@0.18.0
  - @backcast/connector-choozle@0.18.0
  - @backcast/connector-csv@0.18.0
  - @backcast/connector-google-ads@0.18.0
  - @backcast/connector-linkedin-ads@0.18.0
  - @backcast/connector-meta-ads@0.18.0
  - @backcast/connector-sheets@0.18.0
  - @backcast/connector-shopify@0.18.0
  - @backcast/connector-tiktok-ads@0.18.0
  - @backcast/plugins@0.18.0

## 0.17.0

### Minor Changes

- 31cad81: Lookups, custom metrics and the fields a team picks from its sources are always on: `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` are gone, with `lookupTablesEnabled`, `customMetricsEnabled` and `sourceFieldsEnabled` in `@backcast/core` (ADR 0043, 0044). An install that set one to `off` now shows, answers and syncs what it had turned off; what was saved while it was off is kept and comes back as it was.

  Upgrade: the switches no longer exist. Self-hosters: remove `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` from your environment if you set them; they're ignored, and nothing turns these features off.

- a4eaa1d: Every source's own fields are on by default (ADR 0044, Stack A): the Fields page's From your sources, picked GA4 and Google Ads fields in reports, targets, the API and MCP, and their sync.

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
  - @backcast/goals@0.17.0
  - @backcast/demo@0.17.0
  - @backcast/warehouse@0.17.0
  - @backcast/plugin-api@0.17.0
  - @backcast/connector-ga4@0.17.0
  - @backcast/connector-gsc@0.17.0
  - @backcast/connector-hubspot@0.17.0
  - @backcast/connector-klaviyo@0.17.0
  - @backcast/connector-merchant-center@0.17.0
  - @backcast/connector-youtube@0.17.0
  - @backcast/plugins@0.17.0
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

- 9a924d1: The daily catalog read of picked fields (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`. Once a day, before a connection's picks are read, the sync asks the connector's catalog which picked fields the platform still has: a pick with a field gone is marked missing, one that's back resumes backfilling, and each dimension pick's family metrics are written again from the connector. A failed read fails nothing.
- 0c8c3e0: The worker syncs picked fields (ADR 0044, Stack A), behind `BACKCAST_SOURCE_FIELDS` (off unless `on`). After a connection's standard streams, each sync reads the fields a team picked on it, for a connector with the `fields` capability, through the SDK's picked sync: each pick's recent days, then its year of history, a pick at a time. Rows land in `raw.records` and `wh.picked_daily` together (`pickedDestination`), one pick's rows replaced without touching another's. A pick is marked live once its history is in, and missing when the platform no longer has its field, keeping its rows. No connector implements `fields` yet; GA4 is next.

### Patch Changes

- d5feecf: Picked metrics in queries (ADR 0044, Stack A step 5, first part), behind `BACKCAST_SOURCE_FIELDS` with `BACKCAST_SOURCED_METRICS`. The query API takes `field.<name>@<source>`, such as `field.all_conversions_value@google-ads`: a metric a team picked from a source, read from its own pick on that source's connections, added over days and connections with amounts converted, never added to another source's. `meta.picked_fields` says what each one is on each connection (the platform's id and label, type, unit, aggregation, status, cadence), and the `picked_field_missing` warning names one the platform no longer offers. Queries wait for the picked stream's complete day, which the worker now records. The OpenAPI spec is regenerated.
- 41d7329: The connector SDK gains the `fields` capability (ADR 0044, Stack A step 1): a connector can declare its platform's field families, list the account's catalog, check a pick before it's saved and read picked fields as long rows. The SDK plans each read, lands the rows (zeros dropped, long values cut, email-shaped values redacted, 2,000 values a pick a day with the tail folded into `(other)`, a `sum` added and any other metric never added) and keeps each pick's own backfill, so a new pick loads its year without re-reading the others. A stream can list the config keys it reads (`readsConfig`), and a config change resets only the streams reading a changed key; changing the picks resets none. Connecting an account again keeps its picks. Nothing reads picks yet: GA4 and Google Ads implement the capability in later steps, behind `source_fields`.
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
  - @backcast/demo@0.16.0
  - @backcast/connectors-sdk@0.16.0
  - @backcast/connector-ga4@0.16.0
  - @backcast/connector-google-ads@0.16.0
  - @backcast/warehouse@0.16.0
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

## 0.15.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [c6b3a10]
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
- Updated dependencies [4ed98fa]
- Updated dependencies [b07f5cb]
- Updated dependencies [2a2f340]
  - @backcast/db@0.15.0
  - @backcast/goals@0.15.0
  - @backcast/core@0.15.0
  - @backcast/connectors-sdk@0.15.0
  - @backcast/connector-csv@0.15.0
  - @backcast/demo@0.15.0
  - @backcast/plugin-api@0.15.0
  - @backcast/warehouse@0.15.0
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

## 0.14.0

### Minor Changes

- 406d3f1: A plugin can start a session as a member (`sessions.operateAs`) from the worker as well as the web app. The link's host comes from the install's settings (`BACKCAST_BASE_URL` and `BACKCAST_WORKSPACE_DOMAIN`), built by `@backcast/core/hosts`, and both processes start a session through one `beginOperateAs`, with the same checks: https except on localhost, the host's `onOperateAs` before the link is returned, and the TTL.
- 409e25e: The worker records each run of a connection's sync job in a new `sync_runs` table (migration 0074): when it started, and whether it succeeded or failed and when. A host plugin reads each workspace's sync backlog and sync minutes with `syncJobs(tx, { workspaceId?, since })` from `@backcast/db`, as `backcast_system`, without reading pg-boss's tables. It's a stable contract like `lastActive`, and it includes the jobs still queued. Runs are kept 35 days after they end, and the daily sweep deletes them after that.
- 7b87162: A workspace can be scheduled for deletion (ADR 0039). While scheduled it's locked: its API keys, share links and invitations stop working and nothing syncs. When its time comes, the worker shreds its data keys and stored credentials, deletes its warehouse rows a connection, table and month at a time, then the workspace, its jobs and the accounts of people left in no workspace, keeping only a tombstone with no client data. Owners are emailed when deletion is scheduled and when it's done. Migration 0075 adds the schedule to workspaces and the `workspace_deletions` tombstone.

### Patch Changes

- ffb330a: A plugin can resend a verification email or an invitation for a host's support staff, through `core.support` in its `start`: `resendVerification(userId)` and `resendInvitation(workspaceId, invitationId)`. Each sends the same email the app sends, within the same hourly limits, and nothing a customer sends can reach them. An invitation sent again is replaced by a new one, whose link works for seven days; its id comes back as `invitationId`.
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
  - @backcast/warehouse@0.14.0
  - @backcast/demo@0.14.0
  - @backcast/goals@0.14.0
  - @backcast/plugins@0.14.0
  - @backcast/connector-ga4@0.14.0
  - @backcast/connector-gsc@0.14.0
  - @backcast/connector-hubspot@0.14.0
  - @backcast/connector-klaviyo@0.14.0
  - @backcast/connector-merchant-center@0.14.0
  - @backcast/connector-youtube@0.14.0
  - @backcast/connectors-sdk@0.14.0
  - @backcast/connector-choozle@0.14.0
  - @backcast/connector-csv@0.14.0
  - @backcast/connector-google-ads@0.14.0
  - @backcast/connector-linkedin-ads@0.14.0
  - @backcast/connector-meta-ads@0.14.0
  - @backcast/connector-sheets@0.14.0
  - @backcast/connector-shopify@0.14.0
  - @backcast/connector-tiktok-ads@0.14.0

## 0.13.0

### Minor Changes

- 3b9cc7c: Connectors can pseudonymize a person's platform ID with `ctx.pseudonymize(id)` (ADR 0034). It returns the lowercase hex HMAC-SHA256 of the ID under a key for the workspace, which the runner derives from the workspace's earliest data key; the connector never sees the key. The same ID gives the same pseudonym in every connection of a workspace, one that can't be linked to another workspace's, and it survives data key and master key rotation.

  The SDK's `testContext` pseudonymizes under a fixed `TEST_PSEUDONYM_KEY`, or under `pseudonymKey` to stand in for another workspace. The change is additive: no existing connector changes.

- d57c9a2: Operate as (ADR 0030): a plugin can start a time-limited session as a workspace member, so a host's support staff, or an admin helping a colleague, sees exactly what that member sees.

  - Plugins get `core.sessions`, with `operateAs`, `endOperateAs` and `current`. It's optional on `CoreServices`, so code that builds one still compiles. A new optional host service, `onOperateAs`, hears when each session starts and ends.
  - A session opens from a one-use link that works for 2 minutes, lasts at most 30 minutes, never renews, needs https (except on localhost), and leaves the member's own sign-in alone. Migration 0059 stores sessions, keeping only hashes of the link's and the session cookie's tokens.
  - A session is read only unless the plugin asks for `write`, and even then the server allows only a listed set of changes to a brand's setup and reports. It refuses changes to members and roles, API keys, connection credentials, sharing and billing, adding brands, backfills, deletes, and the member's own settings.
  - Every page shows a banner that can't be closed, with **End session**, and hides the host's own links. Logs scrub a link's token from its path.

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
- Updated dependencies [5e0337c]
- Updated dependencies [d57c9a2]
- Updated dependencies [a0f085a]
- Updated dependencies [d75bee8]
- Updated dependencies [8e5fac0]
- Updated dependencies [74b724a]
- Updated dependencies [3b44f04]
- Updated dependencies [ddad6d3]
- Updated dependencies [a57657c]
- Updated dependencies [c277224]
- Updated dependencies [65aaf1a]
- Updated dependencies [1993eb6]
  - @backcast/db@0.13.0
  - @backcast/warehouse@0.13.0
  - @backcast/connector-google-ads@0.13.0
  - @backcast/connector-meta-ads@0.13.0
  - @backcast/connector-tiktok-ads@0.13.0
  - @backcast/connector-linkedin-ads@0.13.0
  - @backcast/connector-choozle@0.13.0
  - @backcast/core@0.13.0
  - @backcast/demo@0.13.0
  - @backcast/connectors-sdk@0.13.0
  - @backcast/connector-ga4@0.13.0
  - @backcast/plugin-api@0.13.0
  - @backcast/connector-klaviyo@0.13.0
  - @backcast/connector-shopify@0.13.0
  - @backcast/connector-youtube@0.13.0
  - @backcast/goals@0.13.0
  - @backcast/connector-gsc@0.13.0
  - @backcast/connector-hubspot@0.13.0
  - @backcast/connector-merchant-center@0.13.0
  - @backcast/connector-csv@0.13.0
  - @backcast/connector-sheets@0.13.0
  - @backcast/plugins@0.13.0

## 0.12.0

### Minor Changes

- 7c4c407: A HubSpot connector (ADR 0022), connected with a HubSpot service key or a private app's access token. It reads new contacts per day by lifecycle stage and original source, as counts with no contact data; and deals as records, replaced whole when they change and removed when HubSpot archives them. Marketing emails aren't loaded yet (#104). A HubSpot connection counts the brand's reporting days. New catalog metrics: `crm_contacts`, `deals_created`, `pipeline_created`, `deals_won`, `deals_lost`, `deals_closed`, `won_revenue`, `won_deals_with_amount`, `deal_win_rate` and `average_deal_size`. Migration 0042 adds `wh.crm_contact_daily`, `wh.crm_deals` and `wh.crm_pipelines`, and the `hubspot` platform app kind. A group-restated warehouse mapping can now upsert names into a dimension table, as window mappings do. See "HubSpot" in the connector docs.

### Patch Changes

- Updated dependencies [b325694]
- Updated dependencies [98bb177]
- Updated dependencies [7c4c407]
- Updated dependencies [282735f]
  - @backcast/db@0.12.0
  - @backcast/connector-hubspot@0.12.0
  - @backcast/warehouse@0.12.0
  - @backcast/demo@0.12.0
  - @backcast/goals@0.12.0
  - @backcast/plugin-api@0.12.0
  - @backcast/connector-ga4@0.12.0
  - @backcast/connector-gsc@0.12.0
  - @backcast/connector-klaviyo@0.12.0
  - @backcast/connector-merchant-center@0.12.0
  - @backcast/plugins@0.12.0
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
- 03a030b: A plugin's `start(core)` runs when the web app and each worker start, with `core.reports` bound to that plugin: it lists the reports made from its templates and proposes their new versions, one workspace at a time.
- 349b9f0: Optional warehouse data retention (ADR 0025). `BACKCAST_RAW_RETENTION_MONTHS` and `BACKCAST_WH_RETENTION_MONTHS` keep the current month and the months before it, 13 or more; unset keeps everything, as before. Once a day the worker drops whole monthly partitions past each limit, through a narrow function only the system role may run (migration 0043), logging each one, and syncs hold a shared lock so it never drops a month being written. Loads never write a month past the limit, and never clear a report month raw can no longer refill. `backcast retention --dry-run` lists what would be dropped and drops nothing. The web app and worker refuse a value under 13 months and warn when report data keeps fewer than 25.

### Patch Changes

- 854c3b5: A connection whose account the platform refuses to every login now says "The login no longer has access to this account." instead of "No login could reach the account. Sign in to the platform again." Signing in again never fixed it: the account's access does. When any of the logins needs signing in again, it still says so. The logins themselves stay working for their other accounts, as before.
- e816ed0: A connection whose every login has spent its own call limit, such as a Meta user's (Meta's error 17), now shows **Waiting for quota** until the first limit resets, instead of **Failing** with "No login could reach the account. Sign in to the platform again." It waits for Meta's reset time, or an hour when Meta doesn't give one. If another of its logins needs signing in again, it still says so.
- 971e8bd: The worker's database pools and advisory locks log through the worker's own logger, so a connection that ends is reported with `service: "worker"` rather than `service: "db"`.
- Updated dependencies [854c3b5]
- Updated dependencies [aedee74]
- Updated dependencies [aa44345]
- Updated dependencies [0e198e6]
- Updated dependencies [2211eb7]
- Updated dependencies [f8d9417]
- Updated dependencies [df4016b]
- Updated dependencies [6e6ed69]
- Updated dependencies [418395b]
- Updated dependencies [6dbf5c3]
- Updated dependencies [03a030b]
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
  - @backcast/core@0.11.0
  - @backcast/connector-csv@0.11.0
  - @backcast/connector-choozle@0.11.0
  - @backcast/warehouse@0.11.0
  - @backcast/goals@0.11.0
  - @backcast/plugin-api@0.11.0
  - @backcast/connector-klaviyo@0.11.0
  - @backcast/connector-linkedin-ads@0.11.0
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

- 95b4a4f: A Google Merchant Center connector (ADR 0022). It reads free listing and Shopping performance from the Merchant API, by day, marketing method and customer country, and per product with each product's catalogue attributes. New catalog metrics read free listings only, so they never double Google Ads' Shopping clicks: `listing_impressions`, `listing_clicks`, `listing_conversions`, `listing_conversion_value`, `listing_ctr` and `listing_conversion_rate`. Connect it by signing in through a Google client, or by pasting one. An advanced account lists its sub-accounts in its place. When the Google client's Cloud project isn't registered with the Merchant API yet, Backcast says so instead of asking you to sign in again. Migration 0041 adds `wh.merchant_products`, `wh.merchant_performance_daily` and `wh.merchant_product_daily`. See "Google Merchant Center" in the connector docs.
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

- Updated dependencies [fd0182b]
- Updated dependencies [0fb38fc]
- Updated dependencies [95b4a4f]
- Updated dependencies [a466234]
- Updated dependencies [eb9a340]
- Updated dependencies [24ac8c3]
- Updated dependencies [2991a2e]
- Updated dependencies [5d6f9b8]
- Updated dependencies [6cc9317]
- Updated dependencies [a5deccd]
- Updated dependencies [c15f87f]
  - @backcast/goals@0.10.0
  - @backcast/core@0.10.0
  - @backcast/connector-merchant-center@0.10.0
  - @backcast/db@0.10.0
  - @backcast/warehouse@0.10.0
  - @backcast/connector-shopify@0.10.0
  - @backcast/connector-tiktok-ads@0.10.0
  - @backcast/demo@0.10.0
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

- dd72675: An optional `workspaceAccess` host service lets a hosted deployment make a workspace read only. Its pages and the read API keep working, changes are refused with the host's message, a banner shows it, and scheduled syncs pause. Members can still leave. `GET /api/auth/get-session` is now a documented contract for a host's own pages. A self-hosted install with no plugins works as before.

### Patch Changes

- Updated dependencies [cd8a7a8]
- Updated dependencies [3885862]
- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/connector-csv@0.9.0
  - @backcast/core@0.9.0
  - @backcast/plugin-api@0.9.0
  - @backcast/db@0.9.0
  - @backcast/connector-sheets@0.9.0
  - @backcast/plugins@0.9.0
  - @backcast/demo@0.9.0
  - @backcast/goals@0.9.0
  - @backcast/warehouse@0.9.0
  - @backcast/connector-ga4@0.9.0
  - @backcast/connector-gsc@0.9.0
  - @backcast/connector-klaviyo@0.9.0
  - @backcast/connectors-sdk@0.9.0
  - @backcast/connector-google-ads@0.9.0
  - @backcast/connector-meta-ads@0.9.0
  - @backcast/connector-shopify@0.9.0

## 0.8.0

### Minor Changes

- 85964db: Connect a CSV file by its link, public or behind an Authorization header, through the same wizard as Google Sheets: read its columns, map them, and its number columns load into the warehouse as custom metrics.
- f465b38: With workspace subdomains on, invitation and connection-alert emails link to the workspace's own host, and a workspace can't take the shared host's label as its address. A new optional `slugPolicy` host service lets a host add its own rules for workspace addresses. Without the setting or a plugin nothing changes.

### Patch Changes

- Updated dependencies [85964db]
- Updated dependencies [f465b38]
  - @backcast/connector-csv@0.8.0
  - @backcast/warehouse@0.8.0
  - @backcast/plugin-api@0.8.0
  - @backcast/core@0.8.0
  - @backcast/connector-sheets@0.8.0
  - @backcast/connector-ga4@0.8.0
  - @backcast/connector-gsc@0.8.0
  - @backcast/connector-klaviyo@0.8.0
  - @backcast/demo@0.8.0
  - @backcast/plugins@0.8.0
  - @backcast/db@0.8.0
  - @backcast/goals@0.8.0
  - @backcast/connectors-sdk@0.8.0
  - @backcast/connector-google-ads@0.8.0
  - @backcast/connector-meta-ads@0.8.0
  - @backcast/connector-shopify@0.8.0

## 0.7.0

### Minor Changes

- ab2e475: Backfill a range of days: owners and admins pick up to twelve months, through yesterday, on a connection or from Health, and the worker reads it again a month at a time on the connection's sync queue.
- c074482: A connected sheet's number columns load into the warehouse as custom metrics (`custom.<header>`), which the query API reads (ADR 0015, migration 0032).

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0
  - @backcast/warehouse@0.7.0
  - @backcast/core@0.7.0
  - @backcast/demo@0.7.0
  - @backcast/goals@0.7.0
  - @backcast/plugin-api@0.7.0
  - @backcast/connector-ga4@0.7.0
  - @backcast/connector-gsc@0.7.0
  - @backcast/connector-klaviyo@0.7.0
  - @backcast/plugins@0.7.0
  - @backcast/connectors-sdk@0.7.0
  - @backcast/connector-google-ads@0.7.0
  - @backcast/connector-meta-ads@0.7.0
  - @backcast/connector-sheets@0.7.0
  - @backcast/connector-shopify@0.7.0

## 0.6.0

### Minor Changes

- 7db4851: Backcast now tells you when a connection goes down. When a login needs someone to sign in again, or a stream fails two syncs in a row, the brand's Overview and Connections pages show a banner naming it, and the workspace's owners and admins get one email; they get one more when it's syncing again. Each owner and admin can turn the emails off for themselves under **Notifications**. Without email set up, the worker logs each alert instead.
- 4927ea3: Plugins can now register with the core. `@backcast/plugin-api` exports `definePlugin` and the first host services, both optional: a master keyring in place of `BACKCAST_MASTER_KEY`, and a sign-up policy in place of "first person, then invited". The web app and the worker read their plugins from the new `@backcast/plugins` package, which is empty in the core, and refuse to start if two plugins set the same service. A self-hosted install has no plugins and behaves as before.
- 6a350a1: Removing a connection is now quick, however much data it synced. The connection leaves the page, every report and every sync at once, with its efforts settled and its logins deleted as before; the worker deletes its data in the background, a month at a time, and retries until it's done. Connecting the same account again waits until that has finished.
- 4977316: Connect a Google Sheets tab from **Add a connection**: sign in with Google (`spreadsheets.readonly`)
  or paste a login, paste the sheet's link, pick the tab, and choose what each column holds (date,
  text, number or skip) with sample values from each column. The mapping is checked as it's made and
  again against the sheet before saving. The worker syncs sheets into raw; reports don't read them yet.
- 1cc8b53: A new **Health** page in the workspace's menu lists every connection across all brands, with its state, when it last synced, the day it's complete through and why its last sync failed. Filter it to **Failing** or **Needs a login**; owners and admins can **Sync now** and pause or resume loading from it, and anyone can open the connection on its brand's page. The brand's **Connections** page shows the last error too. Backcast stores only the kind of failure (migration 0031), never the platform's message, which can quote account data.

### Patch Changes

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
- Updated dependencies [1cc8b53]
  - @backcast/db@0.6.0
  - @backcast/core@0.6.0
  - @backcast/demo@0.6.0
  - @backcast/connector-google-ads@0.6.0
  - @backcast/plugin-api@0.6.0
  - @backcast/plugins@0.6.0
  - @backcast/goals@0.6.0
  - @backcast/connector-sheets@0.6.0
  - @backcast/warehouse@0.6.0
  - @backcast/connector-ga4@0.6.0
  - @backcast/connector-gsc@0.6.0
  - @backcast/connector-klaviyo@0.6.0
  - @backcast/connectors-sdk@0.6.0
  - @backcast/connector-meta-ads@0.6.0
  - @backcast/connector-shopify@0.6.0

## 0.5.0

### Minor Changes

- 25934c4: Shopify shop/redact requests can no longer be lost to a restart. The webhook saves the request before it answers Shopify (and answers with an error, so Shopify retries, if it can't), and the worker carries it out as a `shopify.redact` job, retried with backoff. When Shopify can't say whether a token is revoked (an outage), the job tries again for up to a day before leaving that login for review. A `shopify.redact_sweep` job every 15 minutes sends any request not yet done again, however old, and logs at error level those still not done after a day. Each request records whether everything was erased or something was kept for a person to review.

  Migration `0023_shopify_redactions` adds `shopify_redactions`, with row level security. `@backcast/db` adds `recordShopRedaction`, `shopRedaction`, `finishShopRedaction`, `createShopRedactQueue`, `sendShopRedaction` and `SystemDatabase.pendingShopRedactions`. The sweep needs `DATABASE_SYSTEM_URL` on the worker; the job itself runs without it.

### Patch Changes

- Updated dependencies [25934c4]
- Updated dependencies [217cfd1]
- Updated dependencies [e37e448]
- Updated dependencies [e4d8bac]
- Updated dependencies [aa1bdc0]
  - @backcast/db@0.5.0
  - @backcast/demo@0.5.0
  - @backcast/goals@0.5.0
  - @backcast/warehouse@0.5.0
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

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- bd9baba: After each sync, every paid campaign, email campaign and flow with data on a connection in reports becomes an effort: live, unassigned to an engagement, and linked to its object (ADR 0011). Its name follows the platform's and its dates follow the data until a person edits them; an object that has had no data for a week gets an end date. Klaviyo sends take their own channel (email, SMS or push). Archived efforts keep their links, so their campaigns never come back. Each effort link keeps its object's first and last day of data (migration 0015), so an effort linked to campaigns on several connections takes its dates from all of them.
- bd9baba: Query logs (ADR 0004): each query made with a valid API key records its key, brand, metric keys, optional fields set, granularity, days, status, error code, row count and duration in `query_logs`, never the values asked for or answered. A daily worker job deletes rows older than 30 days. A log write that fails is reported and never changes the answer.
- bd9baba: The worker now runs the Shopify, Google Ads, Meta Ads, GA4, Search Console and Klaviyo connectors. A connection syncs once it has a working login and its account's time zone is recorded, which happens when it's connected. Sheets and CSV wait on a warehouse table for custom data. Shopify's orders stream, which feeds the Orders and AOV metrics, follows in its own change. Without `DATABASE_SYSTEM_URL` the worker now starts with syncs off rather than exiting.

### Patch Changes

- bd9baba: Shopify gains an orders stream: one row per order with when it was placed, its cancellation and its source, so connected stores fill the Orders and AOV metrics. The customer key stays null until the connector SDK can give connectors a workspace key to hash with; no customer id is ever landed.
- bd9baba: Add **Sync now** to each connection on a brand's Connections page, for owners and admins. It queues the same job the dispatcher does, through the new `queueSync` in `@backcast/db` (which the dispatcher now uses too), so a connection is never queued twice or synced twice at once. `createSyncQueue` holds the sync queue's options in one place for the worker and the web app, and `listBrandConnections` now counts `logins.ready`: working logins not backing off.
- Updated dependencies [31fe64a]
- Updated dependencies [cca33f5]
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
- Updated dependencies [0fdee50]
- Updated dependencies [fdf23e6]
  - @backcast/core@0.4.0
  - @backcast/db@0.4.0
  - @backcast/goals@0.4.0
  - @backcast/warehouse@0.4.0
  - @backcast/demo@0.4.0
  - @backcast/connectors-sdk@0.4.0
  - @backcast/connector-ga4@0.4.0
  - @backcast/connector-gsc@0.4.0
  - @backcast/connector-shopify@0.4.0
  - @backcast/connector-klaviyo@0.4.0
  - @backcast/connector-google-ads@0.4.0
  - @backcast/connector-meta-ads@0.4.0

## 0.3.0

### Minor Changes

- ec9611e: Record the newest reporting day each stream's syncs have made complete (`sync_state.complete_through`, migration 0013). A clean run sets it to the day before it started, less the source's reporting lag, once it has read up to that day. It never moves back.
- da28ae6: Daily FX reference rates: the worker fetches the ECB's euro rates after they're published (and at start if they're behind) and writes one row per currency per calendar day to `wh.fx_rates`, carrying the last rate over weekends and holidays for up to a week. The first run fills history from 2015. The request carries nothing about the deployment. Set `BACKCAST_FX=off` for a server without internet access or one that loads its own rates. Needs `DATABASE_SYSTEM_URL`, which compose and the quick start already pass.
- 70b2a8f: Add `syncConnection`: one connection's streams through the SDK's `runSync` into raw and on into wh, with credentials refreshed under the connection's lock and each stream's outcome saved to `sync_state`.
- e43460f: Dispatch connector syncs fairly: a scheduled `sync.dispatch` job finds due connections across workspaces as the system role, most overdue first and a few per workspace, and queues one `sync.connection` job each. A workspace runs at most two syncs at once across all workers. The worker now needs `DATABASE_SYSTEM_URL` once any connector is registered; compose and the quick start pass it.
- f6ce5f9: Syncs run through logins (ADR 0010). Credentials live on logins: `connection_credentials` is gone, the credential store reads `login_credentials` under one lock per login, and new helpers add a login (`saveLogin`), link it to a connection (`linkLogin`) and record how a login or link fared. A sync tries the connection's logins in priority order. A dead login is marked `reauth_required` for every connection it serves; a login that can't reach the account, or whose own quota is spent, backs off on that link; either way the next login reads the same stream. The dispatcher queues a connection only when one of its logins can serve it now.

### Patch Changes

- d1b1129: Declare every job with `defineJob`: payloads may hold only uuids, dates and fixed values, and the job queue refuses undeclared queues and any payload that doesn't match, whichever pg-boss method sends it. pg-boss is pinned to an exact version so schema upgrades are deliberate.
- 37f18af: Connector SDK changes for logins (ADR 0010): the credential store and its refresh lock are keyed by login, and contexts carry `loginId`. A new `AccessDeniedError` says a login works but can't reach this account, and `ReauthRequiredError` now means only that the login itself is dead. `QuotaExhaustedError` says whether the login's or the account's quota ran out. An optional `identityKey` hook (checked by `loginIdentity`) names the person the credentials belong to. Until the logins table lands, the worker uses each connection as its own login.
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
- Updated dependencies [e43460f]
- Updated dependencies [f6ce5f9]
- Updated dependencies [b971654]
  - @backcast/db@0.3.0
  - @backcast/warehouse@0.3.0
  - @backcast/core@0.3.0
  - @backcast/connectors-sdk@0.3.0
  - @backcast/demo@0.3.0

## 0.2.0

### Minor Changes

- 5d5fe95: Load the demo workspace on first boot when `BACKCAST_DEMO=on` (on by default in the quick start): the worker queues an exclusive `demo.load` job unless every demo stream is already recorded as synced over the whole year.
- b15c921: Install pg-boss's jobs schema in the migrate step and start the job runner in the worker (ADR 0008). The app roles get row rights only; the worker fails at boot if migrate hasn't run.

### Patch Changes

- Updated dependencies [471d7fa]
- Updated dependencies [fb43ca4]
- Updated dependencies [72b5934]
- Updated dependencies [21b5eb9]
- Updated dependencies [3d5b631]
- Updated dependencies [17f2f1b]
- Updated dependencies [103cb2d]
- Updated dependencies [e9cb914]
- Updated dependencies [5d5fe95]
- Updated dependencies [b15c921]
- Updated dependencies [e509e34]
- Updated dependencies [bcc67d0]
- Updated dependencies [260fdc5]
- Updated dependencies [479f9e4]
  - @backcast/demo@0.2.0
  - @backcast/db@0.2.0
  - @backcast/core@0.2.0

## 0.1.0

### Minor Changes

- 0cdb166: Encrypt saved credentials with a data key per workspace, wrapped by BACKCAST_MASTER_KEY, and scrub credentials from logs. Self-hosters must set BACKCAST_MASTER_KEY (see docker/.env.example).
- 966e7f8: Ship one Docker image that runs as web, worker or migrate, and a Docker Compose stack for self-hosting with Caddy, Postgres 16 and nightly backups.
- 95c8bdd: Optional server error reporting to your own Sentry or GlitchTip: set SENTRY_DSN. Events are scrubbed of credentials and personal data before they are sent. Off by default.

### Patch Changes

- Updated dependencies [c400222]
- Updated dependencies [0cdb166]
- Updated dependencies [8f31b71]
- Updated dependencies [966e7f8]
- Updated dependencies [95c8bdd]
- Updated dependencies [9dcf9b1]
- Updated dependencies [4535c7e]
  - @backcast/db@0.1.0
  - @backcast/core@0.1.0
