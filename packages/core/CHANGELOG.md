# @backcast/core

## 0.24.0

No changes in this release.

## 0.23.0

### Minor Changes

- e2dad9c: Plugins can email people outside a workspace: up to 20 addresses at a time, in a brand's logo and accent, with a sender's name, a reply address and one PDF. Every copy has its own unsubscribe link, sends are limited per address, workspace and install, and the core keeps no address.

### Patch Changes

- eeb4712: A very long value can no longer slow down the patterns that clean up numbers, web addresses and order attribution. The one that mattered most checks an order's landing page for email addresses, since anyone who visits a store can choose that address.
- 8bb504e: Internal: the code that runs a saved report and puts its answers into rows and words moves out of the web app into `@backcast/report-run`, so the worker can use it. Nothing changes on any page.
- cad34a6: Unsubscribe links for email a plugin sends to people outside a workspace: a page with one button that needs no account, and one-click unsubscribing from mail programs. Run `backcast migrate` (0121).

## 0.22.0

### Patch Changes

- bae0c6b: Scrub invitation tokens from logs, and scrub sync errors before they are stored and shown on the Health page.

## 0.21.0

### Minor Changes

- e4dd7c0: Affiliate metrics (ADR 0056), each Impact.com's own (`affiliate_sales@impact`): `affiliate_actions`, `affiliate_sales` and `affiliate_commission`, which count pending and approved actions and never reversed ones, and the ratios of sums `affiliate_commission_rate` and `affiliate_return_on_commission`. Split them by `affiliate.partner` (a partner's latest name) or `affiliate.state` (`pending` or `approved`). A day the connection synced with no actions reads 0. `affiliate_clicks` and `affiliate_conversion_rate` are in the catalog with no source yet. Affiliate sales are never added to revenue, and commission never to spend or ROAS. The generated metric reference gains an Affiliate page, and the API docs, OpenAPI, and the assistant's and MCP server's tool descriptions name the new breakdowns.

  Upgrade: none.

## 0.20.0

### Minor Changes

- 00f5887: New call and form metrics from CallRail (ADR 0049), each asked for as CallRail's own (`@callrail`): **Calls**, **Answered calls**, **Missed calls**, **Voicemails**, **First-time calls**, **Qualified calls** (what your team marked a good lead), **Call answer rate**, **Call qualified rate**, **Average call duration**, **Call value**, **Form submissions**, **First-time form submissions**, **Qualified form submissions** and **Form submission value**. A day the connection has synced with no calls is 0, and a value no call that day had is no data, never 0. New breakdowns `call.source`, `call.medium`, `call.campaign` (as CallRail reports them, for calls and forms), `call.tracker`, `call.tracker_type` and `form.name`. **Leads** gain CallRail as a second source, `leads@callrail`, from the calls and form submissions a brand chooses, never added to GA4's leads; a custom metric adding the two carries the `attribution_overlap` warning. A brand with CallRail and no GA4 gets `leads@callrail` on its starter Dashboard. Generated metric docs (a Calls and forms page), the API docs and OpenAPI.

  Upgrade: none.

- de98539: Fields can be drafted (ADR 0037). Two kinds of AI draft, `field` and `field_change`, hold a new field of the brand, or new rules, fallback or name for one of its fields, as the field editor saves them. The Fields page opens one above the fields with who drafted it, its summary and its rules in words (a change shows the rules now beside the rules as drafted); **Review and accept** opens the field editor filled in, with its live preview, and **Accept** runs New field's or Save field's own save with every check again. A change to a field someone saved or removed since the draft was made says so and can only be discarded, so it never overwrites their change. A drafted name or value with a number the check couldn't trace keeps Accept off until it's changed or ticked as checked. AI drafts now return the subject they were drafted against. The assistant and MCP tools that make these drafts follow in the next change.

  Upgrade: none.

- 9c0909d: The assistant and MCP keys that can draft can draft fields (ADR 0037). `draft_field` drafts a new field of the brand with its key, label, rules and fallback; `draft_field_change` drafts a new label or fallback, rules replaced by their place, or rules added for one of the brand's fields, never removing anything, and a workspace field only as the brand's own copy. Both are for owners and admins, never in a read-only workspace, checked by running the field editor's own save in a savepoint that's rolled back, and their new names and values are checked for numbers like the summary. The chat's card reads **AI draft · field** or **AI draft · field change** and opens on the Fields page, as does MCP's answer. `PROMPT_VERSION` is `2026-12-20`.

  Upgrade: none.

- bcb7bac: A breakdown of reviews by product now says it leaves Judge.me's store reviews out (ADR 0047), with
  a `not_by_dimension` warning whose new `left_out` field names them (`review.subject` `store`).
  Charts show it as a notice. A `review.subject` filter that keeps store reviews out already, or an
  app with no store reviews in range, gets no warning.
- 168a968: Product review metrics from Okendo and Judge.me (ADR 0047, binding ADR 0022's review metrics): **New reviews**, **New review rating**, **Reviews** (every review to date), **Review rating** (the rating of all of them) and **New verified reviews**, each asked for as one app's own (`new_reviews@okendo`, `new_reviews@judge-me`) and never added together. Ratings are ratios of summed stars over summed reviews, never averages of averages. The catalog gains the `cumulative` aggregation for running totals: a period's value counts every day up to its last, so totals never add up across periods, and there's no data before the first review. New breakdowns `review.rating` (1 to 5 stars), `review.subject` (product or store) and `review.product`, usable in fields like every dimension. Metric reference docs gain a Reviews page.

  Upgrade: none.

- 0e8b646: New SEO metrics from Semrush (ADR 0022, as ADR 0036 changes it), each asked for as Semrush's own (`@semrush`). A domain's monthly figures: **Organic keywords**, **Estimated organic traffic**, **Organic traffic value**, **Backlinks**, **Referring domains** and **Authority Score**, levels as of a calendar month that answer only for one whole month of one domain in one market, never summed across months, domains or markets (`not_by_period` otherwise), and no data, never 0, for a month without a figure. Rank tracking: **Keywords tracked** and **Keywords ranked** beside the existing **Keywords in top 3** and **Keywords in top 10**, each campaign's latest checked day in the period, **Average rank** and **Visibility** as means over the keyword-days that report them, and **Estimated traffic from tracked keywords**. **Organic keywords in top 3** and **in top 10** join the catalog with no source yet. New breakdowns: `seo.domain` (the brand's own domain, or each competitor saved on the brand, which only this breakdown reads), `seo.market` and `rank.keyword`. The metric reference gains an SEO page.

  Upgrade: none.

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

- 85a4e65: New MNTN connector, in beta: streaming TV (CTV) spend, impressions, First Touch conversions and their value, view-through conversions and video plays to 25%, 50%, 75% and 100%, per campaign and day, from an advertiser's pasted Reporting API key. Clicks are read only when MNTN offers them to the advertiser and are otherwise unknown, never 0; clicks and the click rates aren't offered for MNTN until a real account shows what its clicks count (ADR 0051).

  Upgrade: none.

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
- 0bf0c5e: The assistant can draft custom metrics for owners and admins (ADR 0037), from a metric template or its own steps. A draft changes nothing: it shows as a card under the answer, and the person opens it on the Fields page, changes anything in the builder, and accepts or discards it. It's checked as the builder checks a save, and the numbers in its name and summary are checked like an answer's. New read tool `list_metric_templates`.
- 38abddd: Add the Criteo connector: daily campaign and ad set spend, displays, clicks and sales per
  advertiser, from Criteo's Marketing Solutions statistics, in the brand's reporting time zone and
  currency. Workspaces can add Criteo apps under Integrations and connect advertisers by signing in
  with Criteo (from a brand, or once for the workspace with its advertisers mapped to brands) or
  pasting a refresh token. Sales after a click and after a display stay two separate actions, never
  added together; post-click sales are Criteo's purchases. Every metric reads Criteo as its own source
  (`spend@criteo`, `ad_conversions@criteo`), and the Channel field template counts it as
  programmatic.
- 62347bf: Lookups can be drafted (ADR 0037). A second kind of AI draft, `lookup`, holds a new lookup with its entries, or names for one of the brand's lookups' values with no name yet. The Fields page opens one in the lookup card's draft mode: a new lookup as a card of its own, names on the lookup they're for, marked. Change anything, then **Accept** runs New lookup's or Save lookup's own save with every check again; **Discard draft** drops it. A drafted name with a number the check couldn't trace keeps Accept off until it's changed or ticked as checked. The assistant and MCP tools that make these drafts follow in the next change.

  Upgrade: none.

- 78d80a9: The assistant and MCP keys that can draft can draft lookups (ADR 0037). `draft_lookup` proposes names for a lookup's values with no name yet, or a new lookup with its entries, for an owner or admin to open on the Fields page and accept or discard. It's checked by the lookup card's own save in a savepoint that's rolled back, it only adds names, and the names it chose are checked for numbers. The chat's card reads **AI draft · lookup** and opens the lookup's card; MCP answers with the same address. The prompt's version is `2026-12-16.2`.

  Upgrade: none. MCP keys made with **Can draft** get the tool at once.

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
- 76e92f4: AI drafts of targets (ADR 0037): a third draft kind, `target`, opens on its engagement's page, filled into the target form beside what the metric did over its last complete month or quarter. Accept saves it as Add target does; a draft drafted as shared still needs the form's confirmation ticked. The tools that make target drafts come in a later change.
- afe3d8d: The assistant and MCP keys that can draft can draft targets (ADR 0037). `draft_target` proposes a target on one of the brand's engagements, for an owner or admin to open on the engagement's page and accept or discard. It's checked by Add target's own save in a savepoint that's rolled back, it's internal unless it asks for shared (and a shared one still waits for the person to confirm), and its summary is checked for numbers. The chat's card reads **AI draft · target** and opens the engagement's targets; MCP answers with the same address. The prompt's version is `2026-12-16.3`.

  Upgrade: none. MCP keys made with **Can draft** get the tool at once.

## 0.17.0

### Minor Changes

- a498410: Blends become custom metrics (ADR 0045). Migration 0093 copies each blend into a custom metric of the same key and name, across its sources (`metric.<key>`): a sum adds its parts, a ratio divides its sums times its multiplier, a calculated blend keeps its steps. Saved reports, report versions and templates, targets and custom metrics that read `blend.<key>` are rewritten to `metric.<key>`, and the blend tables go. The Blends section of the Fields page, the blend mark, a blend's parts under its number and beside it in CSV files, `blend.` keys, `meta.blends`, the rows' `parts`, MCP's `blends` and a target's `blend`, and the assistant's "blend not named" check are gone. A target on efforts across platforms still shows each platform's part, with no blend mark. Removed exports: the blend schemas of `@backcast/core` (`Blend`, `BlendDefinition`, `isBlendKey`, `QueryBlend`, `ToolBlend` and the rest), the blend helpers of `@backcast/db`, and `checkBlend`, `checkBlendDefinition` and `queryBlendedMetrics` of `@backcast/semantic`.

  Upgrade: blends are custom metrics now, asked for as `metric.<key>` instead of `blend.<key>`. Saved reports, targets and templates are rewritten for you; change saved API calls, MCP prompts and dashboards outside Backcast that ask for `blend.` keys or read `meta.blends` or `parts`. A blend's change log becomes one entry, as it stands. Back up before you upgrade: the down migration brings the blend tables back empty.

- b2947a5: A custom metric may read any sources your team picks (ADR 0045). The builder saves a custom metric whatever it reads: one of one source is still asked for as `metric.<key>@<source>`, and one of several as `metric.<key>`, with no source. There's no "it will be a blend" notice or **Save blend** button any more. In the query API, `meta.metrics` gives each custom metric's `source` (null across sources) and `sources`, every source it reads; one that adds more than one ad platform's own conversions carries `attribution_overlap`. Targets can be set on one. The demo's **Paid cost per order** is now a custom metric.
- 575739c: Custom metrics are on for every install (ADR 0044, Stack B).
- 484b533: Field templates on the Fields page. **Field templates**, beside **New field**, lists starting rules for Channel, Funnel stage and Campaign type. **Use** opens the field editor with the rules filled in and the preview showing what they make of your campaigns; change them to fit your campaign names and save it as your own field. Backcast never adds one on its own. A dialog opened from inside another no longer closes the one beneath it when it closes.
- 31cad81: Lookups, custom metrics and the fields a team picks from its sources are always on: `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` are gone, with `lookupTablesEnabled`, `customMetricsEnabled` and `sourceFieldsEnabled` in `@backcast/core` (ADR 0043, 0044). An install that set one to `off` now shows, answers and syncs what it had turned off; what was saved while it was off is kept and comes back as it was.

  Upgrade: the switches no longer exist. Self-hosters: remove `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` from your environment if you set them; they're ignored, and nothing turns these features off.

- f5aee50: No move to sources and no blend offers (ADR 0045). Backcast no longer rewrites saved reports, templates, Dashboards and targets to sources (neither as the web app starts nor when a report is opened, restored or made from a template), and offers no ready-made blends: none at brand setup, on the Overview, on the Fields page or in place of a total. Migration 0092 drops the offers and the record of brands moved. A module that still names a metric without its source says "Pick a metric", naming it. A target's change log and Backcast's own history entries stay. Removed: `offerReadyMadeBlends`, `BLEND_TEMPLATES` and the other ready-made blend exports of `@backcast/semantic`, the offer helpers of `@backcast/db`, `pointTargetsAt` and `linkProviders` of `@backcast/goals`, and `migrateDefinition` and the rest of `@backcast/reporting`'s migrate module.

  Upgrade: nothing moves saved reports, targets or templates to sources any more. A module or target still on a metric without its source (`spend`) shows "Pick a metric" or isn't measured (`source_required`) until someone picks the metric on its source, or a custom metric your team builds over several sources. Open blend offers are dropped.

- bcae581: The query API's answer gains `meta.picked_dimensions` (ADR 0044): each picked dimension a query used, in `group_by`, `filter` or through a field, lookup or custom metric's filter, on each connection that read it, with the platform's id and label, the other dimensions its pick lands it with, its status, cadence and since when the platform dropped it. Additive: `meta.picked_fields` still lists picked metrics only.
- a4eaa1d: Every source's own fields are on by default (ADR 0044, Stack A): the Fields page's From your sources, picked GA4 and Google Ads fields in reports, targets, the API and MCP, and their sync.
- 6955e12: Metrics by source for everyone (ADR 0042, step 9). Backcast never adds two sources together on its own: every metric reads one source, named in its key (`spend@meta-ads`, `revenue@shopify`), and the only numbers across sources are custom metrics your team builds or picks from a template on the Fields page (ADR 0045). `BACKCAST_SOURCED_METRICS` is gone.

  **For API key holders:** `/v1` isn't published yet (releases are 0.x), so this changes without a new version. A query with a metric key that names no source, such as `spend`, is now refused: `400 source_required`, with `sources` listing the keys the brand has for each one, such as `{ "spend": ["spend@google-ads", "spend@meta-ads"] }`. Ask for each metric on its source, or for a custom metric (`metric.<key>`). `revenue_scope` is ignored for this release and then removed: the source says whose revenue it is. MCP's `query_metrics` refuses the same way, and `list_metrics` without a `brand_id` says every key needs a source and a brand.

  Targets on efforts keep their bare keys, which mean the efforts' own campaigns across their platforms; they're never refused.

  Upgrade: bare metric keys are refused. Self-hosters: remove `BACKCAST_SOURCED_METRICS` from your environment (it's ignored). Saved reports and targets on a metric without its source show "Pick a metric" or aren't measured (`source_required`) until someone picks the metric on its source or a custom metric. API and MCP users: every key in `POST /v1/query` and `query_metrics` must name its source (`spend@meta-ads`) or be a custom metric (`metric.<key>`); a bare key is a `400` with the code `source_required` and, in `sources`, the keys to ask for instead. Call `list_metrics` with a `brand_id` for each brand's keys. Saved calls, scripts and dashboards outside Backcast that send bare keys must be changed before you upgrade.

## 0.16.0

### Minor Changes

- 5982125: Blends have a unit (ADR 0044, Stack B step 4): migration 0088 adds it, fills it in for existing blends from their parts (a sum is its parts' unit; a ratio times 100 a percent; an amount over anything else an amount; any other ratio a plain ratio), and requires it of a calculated blend. The semantic layer's blend check works it out where it can and takes the team's choice for a quotient or product. `meta.blends` gives each blend's `unit`, and a change of unit is in the blend's change log.

  Upgrade: none

- 9101414: Calculated blends (ADR 0044, Stack B step 3): a blend can now be built from a custom metric's filtered and calculated steps over any metric of more than one source, rates, blends and custom metrics included. `checkBlendDefinition` checks one on save as a custom metric is checked (loops through custom metrics and blends, units, rates, numbers, filters), and refuses one that reads a single source, which is a custom metric. Its parts are the metrics its own steps read, each answered under the filters above it, beside its value. A blend that another blend reads can't be deleted, only archived.

  Upgrade: none

- 0418167: Custom metrics in the database (ADR 0044, Stack B step 1): migration 0086 adds custom metrics and their change log, with the schemas and helpers to make, edit, archive, restore and delete them. A custom metric's definition is a tree of filtered and calculated steps over any metric with its source, a blend or another custom metric; it reads one source and is asked for as `metric.<key>@<source>`. One that a report, target, custom metric or blend reads can only be archived, and a blend a custom metric reads can't be deleted either. Nothing reads them yet, and they stay behind `BACKCAST_CUSTOM_METRICS`.

  Upgrade: none

- 317831c: Custom metrics in reports, files, MCP and the assistant (ADR 0044, Stack B step 5), behind `BACKCAST_CUSTOM_METRICS` with `BACKCAST_SOURCED_METRICS`: a report module takes `metric.<key>@<source>` beside sourced keys and blends, the picker lists the brand's custom metrics under **Custom metrics**, and each is named, formatted and exported like a connector's metric ("Brand spend · Google Ads", "Brand spend (Google Ads)"). MCP's `list_metrics` gives them as `team_metrics`, `query_metrics` takes their keys, and the assistant states one as the team's metric with its source.

  Upgrade: none

- bf21b27: Custom metrics in the semantic layer and the query API (ADR 0044, Stack B step 2), behind `BACKCAST_CUSTOM_METRICS`, off by default. With it on (and `BACKCAST_SOURCED_METRICS`), `metric.<key>@<source>` asks for one of the brand's custom metrics, beside sourced keys and blends, and `meta.metrics` describes each one asked for. A custom metric is checked when it's saved: everything it reads exists and has a source in the brand, it never reads itself however deep, units agree where they add, a rate is never added to anything, a number only multiplies or divides, and one that reads two sources is refused as a blend. Each answer adds up every metric it reads over the period first and calculates after, so a ratio is a ratio of sums; filters apply per row, as a field's rules do.

  Upgrade: none

- db9771f: Fields read any dimension (ADR 0043, step 1), behind `BACKCAST_LOOKUP_TABLES`. A custom dimension's rules can read any dimension of any source, such as `web.page` or `order.utm_source`, together with campaign fields and other fields, and a rule can answer a field's whole value as it is. A field is evaluated per row: on a source that doesn't carry a dimension, a condition on it isn't met and the next rule is tried, so each source groups by what it carries, and one carrying none of the field's reads falls to its fallback. Each metric still reads its own source; nothing is added across sources. Distinct counts and stored-period measures don't split by a field, so no one is counted twice. Fields over campaigns answer as before while the flag is off.
- fcb2fa8: Id dimensions (ADR 0043, step 2), behind `BACKCAST_LOOKUP_TABLES`: `group_by` and `filter` take `campaign_id` (every ad platform's campaign id, beside `campaign_name`), Klaviyo's `email.campaign`, `email.campaign_id`, `email.flow` and `email.flow_id`, so email metrics split at all, and Shopify's `product.id`. Each reads a column the warehouse already holds. By `email.campaign` a flow's sends are "(not set)", and by `email.flow` a campaign's, so the groups add up to the whole. With the flag off, a query by one is refused.
- f8b577a: Lookup tables in the database (ADR 0043, step 3): migration 0085 adds lookups, their entries and their change log, with the schemas and helpers to make, save whole, archive, restore and delete them. Each lookup names the values of one dimension of one source, and its key shares the brand's custom field keys. Nothing reads them yet, and they stay behind `BACKCAST_LOOKUP_TABLES`.
- 11a12c6: Lookups are on by default (ADR 0043): lookups on the Fields page, fields that read any dimension of any source, the id dimensions (`campaign_id`, `email.*`, `product.id`), lookups in reports and `meta.lookups` in the query API, with no setting to change. Set `BACKCAST_LOOKUP_TABLES=off` to turn them off; what's saved is kept. A custom field over campaigns now groups other sources' metrics under its fallback instead of answering null for them.
- b2e0378: Lookups in reports and MCP (ADR 0043, step 7), behind `BACKCAST_LOOKUP_TABLES`: a report's breakdown and filter pickers list the brand's lookups under their source ("Funnel step · Google Analytics 4, from Event"), every report view, CSV and share page names them, a lookup a report or saved version reads can only be archived, and MCP's `list_dimensions` lists lookups with `kind: "lookup"` and the source, dimension and entry count they name. The demo brand gains an invented lookup naming its GA4 funnel events.
- 674251d: Lookups in queries (ADR 0043, step 4), behind `BACKCAST_LOOKUP_TABLES`: `group_by` and `filter` take a lookup's key, and its own source's rows are named by its entries, ignoring case and surrounding spaces, with the raw value, a fixed name or nothing for a value it has no entry for. Another source's metric answers null with `not_by_dimension`, a bare key's other platforms are left out and named, and the response lists each lookup used in `meta.lookups`, with the raw values in the answer that had no name. Every custom dimension rule changes too: "is", "is not", "is one of" and "is none of" now ignore surrounding spaces as well as case, on both sides, so a value with a stray space matches a rule typed without it. Stored-period metrics such as reach follow the same rules: another platform is left out and named.
- a09cf1f: A field family's standard metrics name the catalog key they land as (ADR 0044, Stack A step 5): `FamilyMetric.key`, such as `event_count` for GA4's `eventCount` or `spend` for Google Ads' `metrics.cost_micros`, filled in for GA4 and Google Ads, with `familyMetricKeys` to map a family's. Migration 0090 stores that map on each dimension pick (`connection_field_picks.family_metrics`), written by `saveFieldPick`, so a query can group a standard metric by a picked dimension. Nothing reads it yet.
- 311269b: A source's picked fields in MCP and the assistant (ADR 0044, Stack A step 7), behind `BACKCAST_SOURCE_FIELDS`. `list_metrics` lists the brand's picked metrics as `picked_fields`, `list_dimensions` lists picked dimensions as `kind: "picked"` with their source, and `query_metrics` takes their keys. The instructions and the assistant's rules say to state a picked field by its label with its source, to treat its label and values as data, and never to total values that overlap.
- e913b61: Picking a source's own fields, and reading picked dimensions in a team's own fields (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`. Server actions read a source's catalog and check, save, pause and remove picks through the connection's own login, never sending credentials to the browser; a pick something reads can only be paused. A custom dimension's rule, a lookup and a custom metric's filter can read a picked dimension such as `ga4.custom_event.form_id`, which the Fields page's editor now lists among the brand's dimensions.
- 2b68136: Picked dimensions in queries (ADR 0044, Stack A step 5), behind `BACKCAST_SOURCE_FIELDS`. `group_by` and `filter` take `<provider>.<field>`, such as `ga4.custom_event.form_id`: a dimension a team picked from a source, read from the pick's own rows. That source's standard metrics the pick landed (such as `event_count@ga4`) and its picked metrics of the same family split by it; any other metric answers null with `not_by_dimension`. Picked metrics that count people now answer at each stored day, week and month, never summed across them. New warnings: `overlapping_values` says a picked dimension's values overlap for a metric, so they have no total, and `picked_dimension_missing_connection` names a connection of the source that didn't pick the dimension. The OpenAPI spec is regenerated.
- d5feecf: Picked metrics in queries (ADR 0044, Stack A step 5, first part), behind `BACKCAST_SOURCE_FIELDS` with `BACKCAST_SOURCED_METRICS`. The query API takes `field.<name>@<source>`, such as `field.all_conversions_value@google-ads`: a metric a team picked from a source, read from its own pick on that source's connections, added over days and connections with amounts converted, never added to another source's. `meta.picked_fields` says what each one is on each connection (the platform's id and label, type, unit, aggregation, status, cadence), and the `picked_field_missing` warning names one the platform no longer offers. Queries wait for the picked stream's complete day, which the worker now records. The OpenAPI spec is regenerated.
- 1d2db8d: Storage for every source's own fields (ADR 0044, Stack A step 2). Migration 0087 adds `connection_field_picks`, the fields a team picked on a connection with their status and cadence, and two long warehouse tables they land in: `wh.picked_daily` (partitioned by month, one metric's value per pick, dimension values, day or `distinct` period) and `wh.picked_record_fields` (picked attributes of a record stream's records). Each carries `workspace_id` with Row Level Security forced, and goes with its connection. `@backcast/core` gains the pick's shapes (`FieldPickFields`) and the keys picked fields are asked for by (`<provider>.<field>`, `field.<field>@<source>`); `@backcast/db` gains helpers that save, pause, resume and remove picks, keeping the connection's config `picks` in step, and record each catalog read. Nothing writes picks yet: the Fields page does in a later step, behind `BACKCAST_SOURCE_FIELDS`.
- 0c8c3e0: The worker syncs picked fields (ADR 0044, Stack A), behind `BACKCAST_SOURCE_FIELDS` (off unless `on`). After a connection's standard streams, each sync reads the fields a team picked on it, for a connector with the `fields` capability, through the SDK's picked sync: each pick's recent days, then its year of history, a pick at a time. Rows land in `raw.records` and `wh.picked_daily` together (`pickedDestination`), one pick's rows replaced without touching another's. A pick is marked live once its history is in, and missing when the platform no longer has its field, keeping its rows. No connector implements `fields` yet; GA4 is next.

## 0.15.0

### Minor Changes

- 138c7df: Blends in the database (ADR 0042, step 2): tables for a team's blends, their change log and the ready-made blend offers, with the schemas and helpers to make, edit, archive, delete, accept and decline them. Nothing reads them yet, and they stay behind `BACKCAST_SOURCED_METRICS`.
- d3c94f6: MCP names sources and blends (ADR 0042, step 8), behind `BACKCAST_SOURCED_METRICS`. With a brand, `list_metrics` gives each metric the sources the brand has for it, and lists the brand's sources and its blends with their parts. `target_pacing` names each target's source, gives a blend's target its parts and their values, and says in words why a target on several sources added together isn't measured. The server's instructions and the tools' descriptions say Backcast never adds sources together on its own, and that a blend is the team's, with its parts. Every new field is optional, and with the flag off the tools answer as before.
- 4b7d7ba: Blends in the query API (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: ask for a team's blend as `blend.<key>`, a sum or a ratio of sums of sourced parts, each converted on its own day first. Every row carries the blend's `parts`, `meta.blends` describes it, and a blend of several platforms' own claims warns `attribution_overlap`. A blend is checked against the metric catalog before it's stored.
- 1b9ca86: Sources in query answers (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: `meta.sources` names each source a sourced query read and its connections, `group_by` and `filter` take `connection`, bare keys warn `source_required` with the sourced keys the brand has for them, and a sourced key for a platform that never reports the column, such as `thruplays@google-ads`, is refused.
- 7e4f378: What the move to sources changes is recorded as Backcast's (ADR 0042, step 9, behind `BACKCAST_SOURCED_METRICS`): a report's history entry can be Backcast's own, targets gain a change log (a target pointed at a blend a person accepted is now logged as theirs), an offer the migration makes keeps the old metric it replaces and that metric's value, and each brand's migration is recorded once it's done. Nothing writes these yet but the acceptance of a blend.
- b07f5cb: Sourced metric keys (ADR 0042, step 1), behind `BACKCAST_SOURCED_METRICS`, off by default: the query API takes `<metric>@<source>`, such as `spend@meta-ads` or `custom.offline_leads@<connection id>`, and reads each source on its own, never adding two.
- 2a2f340: Targets read one source or a team's blend (ADR 0042, step 7), behind `BACKCAST_SOURCED_METRICS`. A new target picks a metric under the source it reads, or a blend, and says so ("spend from Meta Ads"); a blend's target is marked **Blend** and lists each part's value. A target set before on a metric that adds several sources together isn't measured, and says which sources it added, until the team sets one on a source or a blend. MCP's `target_pacing` gives that as `source_required`.

### Patch Changes

- 430dba1: Blends on the Fields page (ADR 0042, step 4, first part): behind `BACKCAST_SOURCED_METRICS`, the Fields page lists a brand's blends, each with its value over the last 30 days and every part beside it, who made and last changed it, and its change log. Owners and admins archive and restore them.
- 41ecdb0: Reports read sources and blends (ADR 0042, step 6), behind `BACKCAST_SOURCED_METRICS`: a module takes metrics with their source (`spend@meta-ads`) and a team's blends, each labeled with its source ("Spend · Meta Ads"), and a blend is marked **Blend** with its parts one step away. The builder lists metrics by source, then blends; a CSV names each source and puts a blend's parts beside it. A blend a report reads can't be deleted, only archived.

## 0.14.0

### Minor Changes

- 7c30bcb: Each new account remembers where its sign-up came from: the first-touch `utm_source`, `utm_medium` and `utm_campaign` on the sign-up page's URL, kept in `users.signup_source` (migration 0073), or null when it had none. Sign-ups through Google and Microsoft keep them too, carried across the provider's round trip in a short-lived cookie. The app shows it nowhere; a host plugin reads it with `signupSource(tx, userId)` from `@backcast/db`, as `backcast_system`, a stable contract like `lastActive`.

### Patch Changes

- 406d3f1: A plugin can start a session as a member (`sessions.operateAs`) from the worker as well as the web app. The link's host comes from the install's settings (`BACKCAST_BASE_URL` and `BACKCAST_WORKSPACE_DOMAIN`), built by `@backcast/core/hosts`, and both processes start a session through one `beginOperateAs`, with the same checks: https except on localhost, the host's `onOperateAs` before the link is returned, and the TTL.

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

- 19a46a5: A field's rule can match when any of its conditions is true, not only all of them, and can hold a group of conditions that combines its own way, such as "platform is Google Ads, and the name contains brand or search". Rules saved before keep matching as they did.
- f27bdb0: GA4 loads and reports items and users (ADR 0033).

  Items: items viewed, added to cart, checked out and purchased, item revenue and the item view-to-purchase rate, by product, for each day's 2,000 most viewed items. They split by the new `web.item_name`, `web.item_brand` and `web.item_category` dimensions.

  Users: users, total users and returning users, as GA4 counts them for a whole day, a Monday-to-Sunday week or a calendar month, by channel group and for the whole property. A person who visits on two days is one user, so users are never added up across days or channels: any other span has no value, and a new `not_by_period` warning says why.

  Migration 0066 adds the four tables, with row level security. The demo store has all of it.

- c272583: GA4 loads and reports much more of a property's data (ADR 0033).

  The sessions report adds new users, events, add-to-carts, checkouts, purchases, purchase revenue and event value, and five new streams split the same sessions by campaign, by device and new or returning, by landing page, by page and by event name. Paths are stored without query strings, and pages and landing pages keep each day's 2,000 biggest, with the rest folded into one row. Migration 0063 adds the columns and tables, with row level security, and has every GA4 connection load its last year of sessions again so the new columns have history.

  New metrics: new users, events, add-to-carts, checkouts, site purchases, purchase revenue and event value, with bounce rate, average engagement time per session, views and events per session, add-to-cart, checkout, site conversion and cart-to-purchase rates, average purchase value, revenue per session and new user share. Funnel rates count only sessions on rows that report the funnel, so days loaded before this release don't pull them down. Times show as minutes and seconds.

  Queries and reports group and filter by `web.campaign`, `web.device`, `web.new_vs_returning`, `web.landing_page`, `web.page` and `web.event_name`, read only when a query asks for them. A filter value, in a query, a report module or a report control, can now be up to 500 characters, for long page paths. The demo store has all of it.

- bf88b41: Queries and reports can group and filter by a source's own breakdowns (ADR 0032): GA4's session channel group, source and medium (`web.channel_group`, `web.source` and `web.medium`), and Search Console's query and device (`search.query` and `search.device`). In the report builder, a module's breakdown and filters offer them as **GA4 channel**, **GA4 source**, **GA4 medium**, **Search query** and **Search device**, beside platform, campaign and the brand's fields. Devices read as Desktop, Mobile and Tablet, and a filter picker lists at most 500 values.

  A metric whose source lacks the breakdown answers null with `not_by_dimension`, never 0, and the builder says its source doesn't report it. Search Console's query breakdown leaves out the long tail Search Console folds together. A breakdown by one of these that would return more than 100,000 rows (periods times groups) is refused; campaign and custom breakdowns are unchanged. The MCP server's tool descriptions list the new dimensions.

- a0f085a: A platform's day counts as the brand's day of the same date, without a warning on every chart (ADR 0028), and the query API no longer returns `time_zone_mismatch`. Instead, the connections list notes a connection whose days are counted in a different time zone from the brand's, the account picker marks those accounts when you connect, and a GA4 connection says how to change the property's time zone. A new docs page, Time zones, explains which sources are exact (Shopify, HubSpot) and why ad and analytics platforms' days can't be shifted.
- 8e5fac0: Reports by country and region (ADR 0031). Backcast now records where sessions, orders and sales happened, at state or province level and never finer:

  - GA4 adds a stream of sessions by country, region and channel group.
  - Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on the order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place.

  Queries group and filter by `geo.country` and `geo.region`: GA4 metrics (all but leads), and Shopify orders, sales and AOV by each order's place. Other metrics answer null with `not_by_dimension`. The report builder offers both as breakdowns, and reports show a country by its name.

  A report chart by country or by state or region can be drawn as a map: one metric shaded on the world by country or on US states, with the largest places listed under it and every place in a table. The outlines (US Census Bureau and Natural Earth, public domain) are served by Backcast itself and fetched only by a page with a map.

  The demo brand's sessions and orders are spread across every US state and a few places abroad.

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

- d57c9a2: Operate as (ADR 0030): a plugin can start a time-limited session as a workspace member, so a host's support staff, or an admin helping a colleague, sees exactly what that member sees.

  - Plugins get `core.sessions`, with `operateAs`, `endOperateAs` and `current`. It's optional on `CoreServices`, so code that builds one still compiles. A new optional host service, `onOperateAs`, hears when each session starts and ends.
  - A session opens from a one-use link that works for 2 minutes, lasts at most 30 minutes, never renews, needs https (except on localhost), and leaves the member's own sign-in alone. Migration 0059 stores sessions, keeping only hashes of the link's and the session cookie's tokens.
  - A session is read only unless the plugin asks for `write`, and even then the server allows only a listed set of changes to a brand's setup and reports. It refuses changes to members and roles, API keys, connection credentials, sharing and billing, adding brands, backfills, deletes, and the member's own settings.
  - Every page shows a banner that can't be closed, with **End session**, and hides the host's own links. Logs scrub a link's token from its path.

## 0.12.0

No changes in this release.

## 0.11.0

### Minor Changes

- aa44345: The AI assistant's server side (ADR 0024): a turn runs the eight MCP read tools in process, as the person on one brand, plus an exact `compute` tool; every number in the answer is checked against the turn's queries, run again, and flagged when it doesn't trace; conversations are saved privately per person, with a usage row per answer, a rate of 30 questions in 10 minutes and the workspace's monthly token limit. The MCP read tools now take a reader rather than an API key (no change to what they answer), and the data marking moves to `@backcast/core`. Real-model evals run in a manual or nightly "AI evals" workflow when a key is set, never in PR CI.
- 0605047: Say when data retention removed the data (ADR 0025). With `BACKCAST_WH_RETENTION_MONTHS` set, a query whose range starts before the first day kept carries an additive `data_retention` warning (`months`, `removed_before`) in the API, MCP and the AI. Dashboards, reports, the report builder's tables and charts say "Removed by the data retention setting (N months)" instead of "No data" for a period entirely past the limit, with a note when a range reaches back past it. A target whose period is entirely past the limit says the same, and one partly past isn't judged, saying which days were removed (`data_retention` in MCP's `target_pacing`, with `retention_months` and `removed_before`).
- 349b9f0: Optional warehouse data retention (ADR 0025). `BACKCAST_RAW_RETENTION_MONTHS` and `BACKCAST_WH_RETENTION_MONTHS` keep the current month and the months before it, 13 or more; unset keeps everything, as before. Once a day the worker drops whole monthly partitions past each limit, through a narrow function only the system role may run (migration 0043), logging each one, and syncs hold a shared lock so it never drops a month being written. Loads never write a month past the limit, and never clear a report month raw can no longer refill. `backcast retention --dry-run` lists what would be dropped and drops nothing. The web app and worker refuse a value under 13 months and warn when report data keeps fewer than 25.

## 0.10.0

### Minor Changes

- 0fb38fc: An MCP server at `/mcp` (ADR 0021). Claude and other MCP clients can read a workspace's brands, metric catalog, custom metrics, custom dimensions, metrics (the same answers as `POST /v1/query`), target pacing, engagements, efforts and sync status, using an existing API key as a Bearer token. Keys keep their scope: a key for one brand reads only that brand, and internal targets reach only keys made to see them. Every tool only reads, keeps working in a read-only workspace, and marks the text in its results as data. The tools' inputs and outputs are Zod schemas in `@backcast/core`. See "Connect Claude and other MCP clients" in the docs.
- eb9a340: The query API groups and filters by two built-in breakdowns every brand has, `platform` and
  `campaign_name`, beside custom dimensions, and `filter` also takes a list of up to five filters on
  different dimensions, all of which must match (ADR 0019). Both are additive: a request that worked
  before means the same.

### Patch Changes

- a466234: A connection with no login at all, like the demo workspace's, no longer says "Needs a login" on the Connections and Health pages, or shows under Health's "Needs a login" filter. Once it has data it says "Loaded", with a note that it doesn't sync, and MCP's `sync_status` reports its state as `loaded`. The banner and alert emails already never counted it as down, so now every screen agrees. A connection whose logins need signing in again still says "Needs a login".
- 24ac8c3: Logs and error reports scrub a share link's token from its page's path (`/r/<token>`).
- 2991a2e: Add saved reports' storage and definition format (ADR 0019): the `reports` table (migration 0035)
  with RLS and its `system_all` policy, helpers that check a definition before saving it and refuse
  a save that lost a race, and in `@backcast/reporting` the versioned definition schema, the
  report's own controls (a date range, a comparison and filters on any dimension, each with a
  default and an interactive flag, and the URL parser that keeps only a viewer's picks for
  interactive ones), report date ranges, and the compiler that turns each module into query API
  requests. `@backcast/core` exports `MetricKey` and a browser-safe `@backcast/core/query` entry.
  Nothing in the app uses it yet.

## 0.9.0

### Minor Changes

- 3885862: Show which sheets and CSV files feed each custom metric, and warn when one is summed across more than one. A sheet or CSV connection's card lists the custom metrics it **Feeds** and which other connections each is summed with. The query API adds `meta.custom_metrics` (each custom metric asked for, with the connections in reports that feed it) and a `custom_metric_mixed_sources` warning when a custom metric adds up rows from more than one connection, since custom metrics have no unit yet and the sheets' currencies or units may differ.

## 0.8.0

### Minor Changes

- f465b38: With workspace subdomains on, invitation and connection-alert emails link to the workspace's own host, and a workspace can't take the shared host's label as its address. A new optional `slugPolicy` host service lets a host add its own rules for workspace addresses. Without the setting or a plugin nothing changes.

## 0.7.0

### Minor Changes

- c074482: A connected sheet's number columns load into the warehouse as custom metrics (`custom.<header>`), which the query API reads (ADR 0015, migration 0032).

## 0.6.0

### Minor Changes

- 7db4851: Backcast now tells you when a connection goes down. When a login needs someone to sign in again, or a stream fails two syncs in a row, the brand's Overview and Connections pages show a banner naming it, and the workspace's owners and admins get one email; they get one more when it's syncing again. Each owner and admin can turn the emails off for themselves under **Notifications**. Without email set up, the worker logs each alert instead.
- 0b7f4bf: `POST /v1/query` takes `group_by` and `filter` to split or filter by one of the brand's custom fields (ADR 0014). Grouped rows carry `dimensions`. Spend, impressions, clicks and the rates built from them split by campaign, with each rate a ratio of sums within its group; any other metric answers null with a `not_by_dimension` warning. With `compare`, both sides list the same groups in the same order.
- ab222c2: Custom dimensions (ADR 0014) get their table and helpers: a brand's own fields, made of ordered if/then rules over its campaigns with a fallback, and workspace templates that brands inherit until they override them. Migration 0026 adds `custom_dimensions`. The rule shape is a Zod schema in `@backcast/core`, and the helpers refuse a field that reads one that's missing, turned off or itself. Nothing in the app uses them yet.
- 15213da: Each brand has a **Fields** tab: your own ways to group campaigns, such as channel or funnel stage, built from rules over campaign names, types, platforms and accounts. Every field shows what it resolves to over the last 30 days, with the spend no rule caught and examples of those campaigns. Owners and admins add and edit fields in a dialog whose preview updates as they type, with plain-language tests ("contains", "starts with", "has at least N parts") and a pattern test for regular expressions that explains a broken pattern before it can be saved. Fields can be turned off, removed, or reset to the workspace's.
- 7e6e3e7: Owners and admins choose which conversion actions count as a brand's purchases, on its **Conversions** tab. Attributed orders, revenue, ROAS and cost per order then count only those actions everywhere they're read: reports, targets and the API. The page warns when the choice would count the same purchases twice, for example Meta's pixel purchases beside its deduplicated total, a custom conversion beside the event it's built on, or two Google Ads purchase actions on one account. A query that adds up attributed purchases from more than one ad platform carries a new `attribution_overlap` warning.
- 3d3d8c1: The SMTP sender and its settings move to `@backcast/core/email`, so the worker can send email too. Invitations work as before.

## 0.5.0

No changes in this release.

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- bd9baba: Report Shopify revenue as net or gross. A new `revenue_basis` (`net` by default, or `gross` for Shopify's gross sales, before discounts and returns) applies to whole-store revenue and every rate built on it, such as AOV and ROAS. New catalog inputs `gross_sales`, `discounts` and `returns` are signed as Shopify reports them, so gross + discounts + returns = net.
- bd9baba: `POST /v1/query` takes `targets: true` and returns the targets set for the asked metrics on the brand's engagements and efforts that run during the asked days, with every value in force then. What an API key may see is fixed when it's made: shared targets only by default, so its answers never carry internal ones; a key made for internal use also gets internal targets (ADR 0011).

## 0.3.0

### Minor Changes

- fa4a754: Generate the OpenAPI 3.1 document from the Zod schemas (`openApiDocument`, `pnpm openapi`), commit it as `docs/openapi.json`, and serve it at `GET /v1/openapi.json`. Request fields now carry descriptions.
- e50eb96: Queries now stop where the syncs feeding them have synced through: `complete_through` is the earlier of yesterday in the client's zone and the oldest `sync_state.complete_through` among the enabled, in-report streams that land the tables the query reads. Each stream that holds a query back is a new `sync_behind` warning.
- 61adaa6: Serve `POST /v1/query`, authenticated by an API key. A client-scoped key can only name its own client. Every error comes back as an `ApiError` (new in `@backcast/core`) with a stable code: 400, 401, 403, 404, 413, 415 or 500. `QueryError` now says when a client wasn't found. See `docs/api.md`.
- f24f2d8: Add the query API's request and response schemas (`QueryRequest`, `QueryResponse`) in `@backcast/core`, and `runQuery` in `@backcast/semantic`, which answers a request in that shape. Values are decimal strings. `compare` adds `compare_rows` that line up with `rows`, period for period and day for day: each period moved back by the days reported, or to the same dates a year earlier. Their warnings come separately, in `compare_warnings`. The `/v1/query` route that serves it comes next.

## 0.2.0

No changes in this release.

## 0.1.0

### Minor Changes

- 0cdb166: Encrypt saved credentials with a data key per workspace, wrapped by BACKCAST_MASTER_KEY, and scrub credentials from logs. Self-hosters must set BACKCAST_MASTER_KEY (see docker/.env.example).
- 95c8bdd: Optional server error reporting to your own Sentry or GlitchTip: set SENTRY_DSN. Events are scrubbed of credentials and personal data before they are sent. Off by default.
- 9dcf9b1: Add a stale-data check: each stream is fresh, late, stale or never synced, from its last successful sync and the days it covered, and a client takes its worst stream.
