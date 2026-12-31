# @backcast/goals

## 0.24.0

### Patch Changes

- Updated dependencies [2402471]
- Updated dependencies [9834cbf]
  - @backcast/db@0.24.0

## 0.23.0

### Patch Changes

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
- Updated dependencies [bee1252]
- Updated dependencies [e2dad9c]
- Updated dependencies [98c3da3]
- Updated dependencies [e375ad7]
- Updated dependencies [085fdbf]
- Updated dependencies [0105835]
- Updated dependencies [af6e5b1]
- Updated dependencies [42d014f]
- Updated dependencies [f9ccffb]
- Updated dependencies [26ae5ec]
- Updated dependencies [cad34a6]
  - @backcast/db@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [032f73d]
- Updated dependencies [b6deed7]
- Updated dependencies [1233dfb]
- Updated dependencies [c02e2d0]
- Updated dependencies [8e8d5b8]
  - @backcast/db@0.22.0

## 0.21.0

### Minor Changes

- be3df4b: Attentive as its own SMS and email source (ADR 0055). Its one-time messages load into the email tables as campaigns and its automated messages as flows, by channel, with the orders its Conversions feed attributes to them as `attentive_attributed_order`. Its texts feed the SMS metrics (`sms_clicks@attentive`, `sms_conversions@attentive` and so on) and its emails the email metrics (`open_rate@attentive`), never added into another platform's. Attentive's feed has no text delivery event, so a text's delivered is its sends: the catalog gains a rate-level source rule (`notFrom`, ADR 0058 item 2), and `sms_delivery_rate` has no Attentive source, so asking for `sms_delivery_rate@attentive` is refused, and a bare `sms_delivery_rate` leaves Attentive's rows out of both its parts, while its click and unsubscribe rates still read it. Effort discovery covers Attentive's messages. The metric reference lists Attentive where it feeds a metric. No migration.

  Upgrade: none.

- 97ddd63: Mailchimp becomes a third email source (ADR 0026, amended at build). Its campaigns load into the email campaign tables as `send_channel` `email`, one row per campaign on the brand day it was sent, so every email input and rate has a Mailchimp source, `delivered@mailchimp`, `open_rate@mailchimp` and so on, never added to Klaviyo's or HubSpot's. **Email conversions** and **Email conversion value** gain Mailchimp as a source too, from the orders a connected store attributes to a campaign; an account with no store leaves them unknown. Each Mailchimp campaign becomes an email campaign effort. The worker syncs Mailchimp, and the generated email metric docs list it.

  Upgrade: none.

- 96a4338: Omnisend becomes an email source (issue #339, ADR 0026 amended at build). The worker syncs Omnisend connections, and their campaigns and automations land in the email tables as campaigns and flows, by email, SMS and push. Every email metric and rate has an Omnisend source (`delivered@omnisend`, `open_rate@omnisend` and so on), never added into Klaviyo's or HubSpot's, and Omnisend's attributed orders and revenue are its `email_conversions@omnisend` and `email_conversion_value@omnisend`. Each campaign and automation with data becomes an effort.

  Upgrade: none.

### Patch Changes

- Updated dependencies [3edd1c7]
- Updated dependencies [6266fb6]
- Updated dependencies [30b88a9]
  - @backcast/db@0.21.0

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

## 0.19.0

### Patch Changes

- 85a4e65: New MNTN connector, in beta: streaming TV (CTV) spend, impressions, First Touch conversions and their value, view-through conversions and video plays to 25%, 50%, 75% and 100%, per campaign and day, from an advertiser's pasted Reporting API key. Clicks are read only when MNTN offers them to the advertiser and are otherwise unknown, never 0; clicks and the click rates aren't offered for MNTN until a real account shows what its clicks count (ADR 0051).

  Upgrade: none.

- Updated dependencies [67fd1f8]
- Updated dependencies [071f0ff]
- Updated dependencies [1b85b5b]
- Updated dependencies [44c3fd2]
- Updated dependencies [c5d13dc]
- Updated dependencies [dd29922]
- Updated dependencies [144cb22]
  - @backcast/db@0.19.0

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
- 770780e: HubSpot marketing emails (ADR 0026). The HubSpot connector gains a `marketing_emails` stream: each email that has sent, on the day it was published, with its sent, delivered, bounced, open, click and unsubscribe counts, re-read for 60 days. They land in the email tables as HubSpot's own source (`delivered@hubspot`, `open_rate@hubspot` and so on), never added into Klaviyo's, and each email becomes an effort. HubSpot attributes no orders to an email, so migration 0101 lets an email's conversions be unknown (all three columns null together), and email conversions stay Klaviyo's alone. A portal without Marketing Hub, or a key without the `content` scope, reads no emails and stays healthy.

  Upgrade: none. The migration runs on start. Add the `content` scope to a HubSpot key to load its portal's marketing emails.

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

## 0.17.0

### Minor Changes

- f5aee50: No move to sources and no blend offers (ADR 0045). Backcast no longer rewrites saved reports, templates, Dashboards and targets to sources (neither as the web app starts nor when a report is opened, restored or made from a template), and offers no ready-made blends: none at brand setup, on the Overview, on the Fields page or in place of a total. Migration 0092 drops the offers and the record of brands moved. A module that still names a metric without its source says "Pick a metric", naming it. A target's change log and Backcast's own history entries stay. Removed: `offerReadyMadeBlends`, `BLEND_TEMPLATES` and the other ready-made blend exports of `@backcast/semantic`, the offer helpers of `@backcast/db`, `pointTargetsAt` and `linkProviders` of `@backcast/goals`, and `migrateDefinition` and the rest of `@backcast/reporting`'s migrate module.

  Upgrade: nothing moves saved reports, targets or templates to sources any more. A module or target still on a metric without its source (`spend`) shows "Pick a metric" or isn't measured (`source_required`) until someone picks the metric on its source, or a custom metric your team builds over several sources. Open blend offers are dropped.

### Patch Changes

- a498410: Blends become custom metrics (ADR 0045). Migration 0093 copies each blend into a custom metric of the same key and name, across its sources (`metric.<key>`): a sum adds its parts, a ratio divides its sums times its multiplier, a calculated blend keeps its steps. Saved reports, report versions and templates, targets and custom metrics that read `blend.<key>` are rewritten to `metric.<key>`, and the blend tables go. The Blends section of the Fields page, the blend mark, a blend's parts under its number and beside it in CSV files, `blend.` keys, `meta.blends`, the rows' `parts`, MCP's `blends` and a target's `blend`, and the assistant's "blend not named" check are gone. A target on efforts across platforms still shows each platform's part, with no blend mark. Removed exports: the blend schemas of `@backcast/core` (`Blend`, `BlendDefinition`, `isBlendKey`, `QueryBlend`, `ToolBlend` and the rest), the blend helpers of `@backcast/db`, and `checkBlend`, `checkBlendDefinition` and `queryBlendedMetrics` of `@backcast/semantic`.

  Upgrade: blends are custom metrics now, asked for as `metric.<key>` instead of `blend.<key>`. Saved reports, targets and templates are rewritten for you; change saved API calls, MCP prompts and dashboards outside Backcast that ask for `blend.` keys or read `meta.blends` or `parts`. A blend's change log becomes one entry, as it stands. Back up before you upgrade: the down migration brings the blend tables back empty.

- b2947a5: A custom metric may read any sources your team picks (ADR 0045). The builder saves a custom metric whatever it reads: one of one source is still asked for as `metric.<key>@<source>`, and one of several as `metric.<key>`, with no source. There's no "it will be a blend" notice or **Save blend** button any more. In the query API, `meta.metrics` gives each custom metric's `source` (null across sources) and `sources`, every source it reads; one that adds more than one ad platform's own conversions carries `attribution_overlap`. Targets can be set on one. The demo's **Paid cost per order** is now a custom metric.
- Updated dependencies [a498410]
- Updated dependencies [b2947a5]
- Updated dependencies [71dba73]
- Updated dependencies [4bb9b53]
- Updated dependencies [0bae06c]
- Updated dependencies [f5aee50]
  - @backcast/db@0.17.0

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

## 0.15.0

### Minor Changes

- eb20048: Blends know the targets that read them (ADR 0042, step 7), behind `BACKCAST_SOURCED_METRICS`. Accepting a ready-made blend points the brand's targets that were waiting for it, on the total it stands for, at the blend. A blend a target reads can't be deleted, and the Fields page offers **Delete blend** for one nothing reads.
- 7e4f378: What the move to sources changes is recorded as Backcast's (ADR 0042, step 9, behind `BACKCAST_SOURCED_METRICS`): a report's history entry can be Backcast's own, targets gain a change log (a target pointed at a blend a person accepted is now logged as theirs), an offer the migration makes keeps the old metric it replaces and that metric's value, and each brand's migration is recorded once it's done. Nothing writes these yet but the acceptance of a blend.
- 4ed98fa: Targets move to sources (ADR 0042, step 9), behind `BACKCAST_SOURCED_METRICS`. The move that runs when the app starts with it on now takes each brand's targets too, as Backcast, with each change in the target's log: a target that read one source is set on it, one that added several waits for the blend offered for it (cost per lead and cost per new customer included), and an effort's target reads the platforms of its campaigns. Accepting any blend Backcast offered points the targets that waited for it at the blend.
- 2a2f340: Targets read one source or a team's blend (ADR 0042, step 7), behind `BACKCAST_SOURCED_METRICS`. A new target picks a metric under the source it reads, or a blend, and says so ("spend from Meta Ads"); a blend's target is marked **Blend** and lists each part's value. A target set before on a metric that adds several sources together isn't measured, and says which sources it added, until the team sets one on a source or a blend. MCP's `target_pacing` gives that as `source_required`.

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

## 0.14.0

### Patch Changes

- Updated dependencies [406d3f1]
- Updated dependencies [7c30bcb]
- Updated dependencies [ffb330a]
- Updated dependencies [409e25e]
- Updated dependencies [b62c06b]
- Updated dependencies [7b87162]
- Updated dependencies [290c3f5]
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

## 0.10.0

### Minor Changes

- c15f87f: Add the TikTok Ads connector: daily campaign spend, impressions, clicks and conversions per
  advertiser, loaded into the same ad tables as Google Ads and Meta. Workspaces can add TikTok apps
  under Apps and connect advertisers by signing in with TikTok or pasting a token, then pick them
  from the account picker. Every TikTok campaign becomes an effort after its sync, and TikTok's
  website purchases can be chosen as the brand's purchases.

### Patch Changes

- fd0182b: Engagements show how many active efforts they have. The count read the effort's own columns instead of the engagement's, so every engagement said it had none.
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

### Patch Changes

- @backcast/db@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0

## 0.6.0

### Minor Changes

- 0688124: Owners and admins can remove a connection from a brand's **Connections** page. After a confirmation, it deletes the connection, all the data it synced and its sync history, and the efforts found only in that account that are still as discovery left them. By default it also deletes the logins no other connection uses, with their saved credentials; untick the box to keep them. To stop syncing but keep the data, turn off **Load new data** instead.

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

### Patch Changes

- Updated dependencies [25934c4]
- Updated dependencies [217cfd1]
- Updated dependencies [e37e448]
- Updated dependencies [e4d8bac]
- Updated dependencies [aa1bdc0]
  - @backcast/db@0.5.0

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- 25a3e0f: `createTarget` checks the engagement or effort itself: a missing one, or another brand's, gets `GoalNotFoundError`, and an archived one is refused with `GoalRuleError`. A target shared from the start needs `createdBy`, recorded as who shared it and when, as `setTargetVisibility` records a later share.
- bd9baba: After each sync, every paid campaign, email campaign and flow with data on a connection in reports becomes an effort: live, unassigned to an engagement, and linked to its object (ADR 0011). Its name follows the platform's and its dates follow the data until a person edits them; an object that has had no data for a week gets an end date. Klaviyo sends take their own channel (email, SMS or push). Archived efforts keep their links, so their campaigns never come back. Each effort link keeps its object's first and last day of data (migration 0015), so an effort linked to campaigns on several connections takes its dates from all of them.
- bd9baba: Helpers to manage goals: list, create and update engagements; list efforts (unassigned, by engagement, channel or dates), assign them, rename them, set their dates, archive, merge and delete those with no campaigns; create targets, change a target's value from a day on (history keeps the value in force at the time), and share a target as an explicit, recorded change. `listTargets` filters by reader, so a reader of shared targets never receives an internal target.
- 0fdee50: Targets on an engagement show how they're doing: On track or Off track while the period runs, Met or Missed once it's over, with the value so far against the target and, for metrics that add up over days, where pace would put it. Budgets to stay below are paced too. Each period is judged on the value in force on its last day, from finished, synced days only, read through the semantic layer. `@backcast/goals` adds the pure rules (`targetSpan`, `measuredSpan`, `valueForSpan`, `assessTarget`). Targets on efforts, and engagement targets that count only its efforts, say their progress isn't measured yet.
- fdf23e6: Adds `listTargetVersions`: a target's values over time, latest first, each with the days it held. It is held to the target's brand and workspace like the other goals helpers, and takes a `reader`: a `shared` reader never gets an internal target's history.

### Patch Changes

- bd9baba: The package description drops initiatives (ADR 0011).
- bd9baba: `assignEfforts` refuses an archived engagement, and holds the engagement while efforts move in, so it can't be archived at the same moment. `setTargetValue` can now start a target earlier, from a day before every value set so far, without changing any value already in force; changing a value from a day between set values is still refused, with a message that says which day to change from.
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

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
