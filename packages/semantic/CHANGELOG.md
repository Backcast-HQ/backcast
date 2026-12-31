# @backcast/semantic

## 0.24.0

### Patch Changes

- Updated dependencies [2402471]
- Updated dependencies [9834cbf]
  - @backcast/db@0.24.0
  - @backcast/goals@0.24.0
  - @backcast/warehouse@0.24.0
  - @backcast/core@0.24.0
  - @backcast/reporting@0.24.0

## 0.23.0

### Minor Changes

- e3bccf7: A plugin can show every brand's Overview side by side. `core.query.portfolio`, and `portfolioRows`
  in `@backcast/semantic`, give a row per brand the member can see: its headline numbers, each naming
  its one source and equal to the brand's own page, its running targets with their pace, and what's
  missing for want of an exchange rate.

### Patch Changes

- 4a5b411: A `client` role for people a team reports to (migration 0123): read-only, always held to some brands, and refused by every page and action that doesn't let clients in. A client sees their brands' Overview, published reports and social posts, with shared targets and notes only. A plugin's email to `members` goes to the team and never to clients, its `replyTo` can't be a client's address, and `core.query` and `core.goals` give a client their own brands with shared targets, whatever is asked for. Nothing in the app gives the role yet.
- 2d78388: A plugin can read many brands at once. `core.query.run` gives one answer per brand the member named
  can see, in one currency if asked, with each ratio's parts and whether a metric may be totaled.
  `core.goals.progress` gives each brand's targets with the pace its own page shows.
- eeb4712: A very long value can no longer slow down the patterns that clean up numbers, web addresses and order attribution. The one that mattered most checks an order's landing page for email addresses, since anyone who visits a store can choose that address.
- 27aa587: The assistant's tools read as the person asking, held to the brands their membership gives, instead of as the workspace. `portfolioRows` refuses a transaction that wasn't opened with `withMember` for the user it names. A lookup shared by the whole workspace lists only the entries for values the brand has, to someone who can't see every brand, and the Posts tab offers only lookups on the brand's own sources.
- e375ad7: Plugins can ask for a written summary of a published report (`core.ai.summarize`), with the workspace's own model and limits. It's always a draft: every number is checked against a fresh run of the report, and those that don't trace come back named for whoever approves it. Run `backcast migrate` (0124). The worker calls the model too, so set `BACKCAST_AI_EGRESS_ALLOW` there as on the web app (Compose and the quick start already do); it won't start on an entry it can't read.
- 4d4300f: A query inside Backcast can answer amounts in a currency other than the brand's own, converted at
  each day's rate, and give each ratio's numerator and denominator. The public query API is unchanged.
- 8bb504e: Internal: the code that runs a saved report and puts its answers into rows and words moves out of the web app into `@backcast/report-run`, so the worker can use it. Nothing changes on any page.
- 349da19: How a target is doing, how a metric is named, and which sources a brand's Overview reads now live in
  the semantic layer, where every reader can use them. Nothing on a page changes.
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
- Updated dependencies [e3bccf7]
- Updated dependencies [8bb504e]
- Updated dependencies [0105835]
- Updated dependencies [af6e5b1]
- Updated dependencies [42d014f]
- Updated dependencies [f9ccffb]
- Updated dependencies [26ae5ec]
- Updated dependencies [cad34a6]
  - @backcast/db@0.23.0
  - @backcast/core@0.23.0
  - @backcast/reporting@0.23.0
  - @backcast/goals@0.23.0
  - @backcast/warehouse@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [032f73d]
- Updated dependencies [b6deed7]
- Updated dependencies [1233dfb]
- Updated dependencies [bae0c6b]
- Updated dependencies [c02e2d0]
- Updated dependencies [8e8d5b8]
  - @backcast/db@0.22.0
  - @backcast/core@0.22.0
  - @backcast/warehouse@0.22.0

## 0.21.0

### Minor Changes

- e4dd7c0: Affiliate metrics (ADR 0056), each Impact.com's own (`affiliate_sales@impact`): `affiliate_actions`, `affiliate_sales` and `affiliate_commission`, which count pending and approved actions and never reversed ones, and the ratios of sums `affiliate_commission_rate` and `affiliate_return_on_commission`. Split them by `affiliate.partner` (a partner's latest name) or `affiliate.state` (`pending` or `approved`). A day the connection synced with no actions reads 0. `affiliate_clicks` and `affiliate_conversion_rate` are in the catalog with no source yet. Affiliate sales are never added to revenue, and commission never to spend or ROAS. The generated metric reference gains an Affiliate page, and the API docs, OpenAPI, and the assistant's and MCP server's tool descriptions name the new breakdowns.

  Upgrade: none.

- be3df4b: Attentive as its own SMS and email source (ADR 0055). Its one-time messages load into the email tables as campaigns and its automated messages as flows, by channel, with the orders its Conversions feed attributes to them as `attentive_attributed_order`. Its texts feed the SMS metrics (`sms_clicks@attentive`, `sms_conversions@attentive` and so on) and its emails the email metrics (`open_rate@attentive`), never added into another platform's. Attentive's feed has no text delivery event, so a text's delivered is its sends: the catalog gains a rate-level source rule (`notFrom`, ADR 0058 item 2), and `sms_delivery_rate` has no Attentive source, so asking for `sms_delivery_rate@attentive` is refused, and a bare `sms_delivery_rate` leaves Attentive's rows out of both its parts, while its click and unsubscribe rates still read it. Effort discovery covers Attentive's messages. The metric reference lists Attentive where it feeds a metric. No migration.

  Upgrade: none.

- 97ddd63: Mailchimp becomes a third email source (ADR 0026, amended at build). Its campaigns load into the email campaign tables as `send_channel` `email`, one row per campaign on the brand day it was sent, so every email input and rate has a Mailchimp source, `delivered@mailchimp`, `open_rate@mailchimp` and so on, never added to Klaviyo's or HubSpot's. **Email conversions** and **Email conversion value** gain Mailchimp as a source too, from the orders a connected store attributes to a campaign; an account with no store leaves them unknown. Each Mailchimp campaign becomes an email campaign effort. The worker syncs Mailchimp, and the generated email metric docs list it.

  Upgrade: none.

- 96a4338: Omnisend becomes an email source (issue #339, ADR 0026 amended at build). The worker syncs Omnisend connections, and their campaigns and automations land in the email tables as campaigns and flows, by email, SMS and push. Every email metric and rate has an Omnisend source (`delivered@omnisend`, `open_rate@omnisend` and so on), never added into Klaviyo's or HubSpot's, and Omnisend's attributed orders and revenue are its `email_conversions@omnisend` and `email_conversion_value@omnisend`. Each campaign and automation with data becomes an effort.

  Upgrade: none.

- 35709e3: The Fields page's metric templates gain an SMS group, next to Email (ADR 0058): revenue per SMS delivered and SMS placed order rate, each for Klaviyo and for Omnisend, over that platform's own texts delivered.

  Upgrade: none.

- 35709e3: SMS metrics (ADR 0058). Klaviyo's and Omnisend's texts, stored in the email tables since their first sync, become reportable with no resync: `sms_sent`, `sms_delivered`, `sms_failed`, `sms_clicks`, `sms_unsubscribes`, `sms_conversions` and `sms_conversion_value`, and the rates `sms_click_rate`, `sms_unsubscribe_rate` and `sms_delivery_rate`, each a ratio of sums. Each is asked for by source (`sms_clicks@klaviyo`). There's no SMS open rate, and SMS never adds into the email metrics, which don't change. The `email.*` dimensions split the SMS metrics too. The metric reference's Email page becomes Email and SMS, and the Klaviyo, Omnisend and query API pages say what the SMS metrics read.

  Upgrade: none.

### Patch Changes

- 0adc04f: Yotpo's review counts land in the product review tables as their own source (ADR 0047, #344), so `new_reviews@yotpo`, `review_rating@yotpo` and the other review metrics read them, never added to Okendo's or Judge.me's. Yotpo's site reviews are `store` reviews under `review.subject`, and a breakdown by `review.product` names Yotpo's products by id, since its reviews carry no product name.

  Upgrade: none.

- 30b88a9: Skio as its own subscriptions source (ADR 0057, issue #350). The worker syncs Skio, and its subscription lines land in `wh.subscriptions`, `wh.subscription_products` and `wh.subscription_snapshot` beside Recharge's, never added to them: new, canceled and active subscriptions, churn and their breakdowns now answer `@skio`. Skio writes no charges, so subscription charges, revenue and refunds stay Recharge's alone. Migration 0115 adds `paused` to `wh.subscriptions.status`: a paused subscription is neither active nor canceled, so a pause is never churn.

  Upgrade: migration 0115 runs on its own. Its down deletes paused subscriptions, which a Skio backfill reads back.

- 3ab85e6: Count a fall in email unsubscribes as good, as the unsubscribe rate and SMS unsubscribes already do, so a rise no longer shows green.
- Updated dependencies [e4dd7c0]
- Updated dependencies [3edd1c7]
- Updated dependencies [be3df4b]
- Updated dependencies [97ddd63]
- Updated dependencies [96a4338]
- Updated dependencies [4dbf516]
- Updated dependencies [6266fb6]
- Updated dependencies [0adc04f]
- Updated dependencies [30b88a9]
  - @backcast/core@0.21.0
  - @backcast/db@0.21.0
  - @backcast/warehouse@0.21.0

## 0.20.0

### Minor Changes

- 00f5887: New call and form metrics from CallRail (ADR 0049), each asked for as CallRail's own (`@callrail`): **Calls**, **Answered calls**, **Missed calls**, **Voicemails**, **First-time calls**, **Qualified calls** (what your team marked a good lead), **Call answer rate**, **Call qualified rate**, **Average call duration**, **Call value**, **Form submissions**, **First-time form submissions**, **Qualified form submissions** and **Form submission value**. A day the connection has synced with no calls is 0, and a value no call that day had is no data, never 0. New breakdowns `call.source`, `call.medium`, `call.campaign` (as CallRail reports them, for calls and forms), `call.tracker`, `call.tracker_type` and `form.name`. **Leads** gain CallRail as a second source, `leads@callrail`, from the calls and form submissions a brand chooses, never added to GA4's leads; a custom metric adding the two carries the `attribution_overlap` warning. A brand with CallRail and no GA4 gets `leads@callrail` on its starter Dashboard. Generated metric docs (a Calls and forms page), the API docs and OpenAPI.

  Upgrade: none.

- ca3ea18: LinkedIn Pages reads post snapshots (ADR 0052, section 6). A new `post_snapshots` stream reads each of the page's posts' lifetime counts from LinkedIn's share statistics (`shares=List(...)` and `ugcPosts=List(...)`, 20 posts a request) every 6 hours: daily for a post's first 30 days, then on days 60 and 90, and every post of the last 364 days once on a connection's first read. Each lands in `wh.social_post_snapshot` with impressions, unique impressions as reach, clicks, reactions as likes, comments and reposts; LinkedIn gives no views, video views or saves per post. A grant without `r_organization_social` lands nothing and says so in the stream's cursor for the Posts tab, while the page's totals keep syncing. Post engagements, post reach and posts measured (and their per-post forms) now read LinkedIn; post views and the post engagement rate say they have no LinkedIn source instead of answering no data, and posts published counts LinkedIn's posts.

  Upgrade: none.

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

- 0e8b646: New SEO metrics from Semrush (ADR 0022, as ADR 0036 changes it), each asked for as Semrush's own (`@semrush`). A domain's monthly figures: **Organic keywords**, **Estimated organic traffic**, **Organic traffic value**, **Backlinks**, **Referring domains** and **Authority Score**, levels as of a calendar month that answer only for one whole month of one domain in one market, never summed across months, domains or markets (`not_by_period` otherwise), and no data, never 0, for a month without a figure. Rank tracking: **Keywords tracked** and **Keywords ranked** beside the existing **Keywords in top 3** and **Keywords in top 10**, each campaign's latest checked day in the period, **Average rank** and **Visibility** as means over the keyword-days that report them, and **Estimated traffic from tracked keywords**. **Organic keywords in top 3** and **in top 10** join the catalog with no source yet. New breakdowns: `seo.domain` (the brand's own domain, or each competitor saved on the brand, which only this breakdown reads), `seo.market` and `rank.keyword`. The metric reference gains an SEO page.

  Upgrade: none.

- 8ee1e7e: Google Ads campaign changes no longer go missing when the login can't read the account's change
  history (ADR 0053). A new `settings_snapshot` stream reads each campaign's status, daily budget
  (only a daily one), and each ad group's status, every 6 hours. Backcast
  compares one day's with the day before's only while the change history is refused, as it does for
  Meta, so a connection never gets both, and each change is flagged "on or before" the day it was
  seen. The query API's `change_log_unavailable` warning now says `fallback: snapshot` for Google.

  Upgrade: none.

### Patch Changes

- Updated dependencies [00f5887]
- Updated dependencies [bf17c0d]
- Updated dependencies [5f697dc]
- Updated dependencies [de98539]
- Updated dependencies [9c0909d]
- Updated dependencies [9b183a0]
- Updated dependencies [b1e32bd]
- Updated dependencies [ca3ea18]
- Updated dependencies [01965bf]
- Updated dependencies [1a77f76]
- Updated dependencies [5afe453]
- Updated dependencies [bcb7bac]
- Updated dependencies [168a968]
- Updated dependencies [1537002]
- Updated dependencies [0e8b646]
- Updated dependencies [2134693]
- Updated dependencies [ce96a1d]
- Updated dependencies [24d6604]
- Updated dependencies [8ee1e7e]
- Updated dependencies [34d1d3c]
- Updated dependencies [4b5b332]
  - @backcast/core@0.20.0
  - @backcast/db@0.20.0
  - @backcast/warehouse@0.20.0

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

- a00eb29: New LinkedIn Pages connector, in beta (ADR 0022): a company page's organic impressions, clicks, reactions, comments, shares, net and paid follower gains and follower count by day, with the posts it published, from LinkedIn's Community Management API. It signs in through a LinkedIn app of its own, since LinkedIn allows that product only alone on an app; LinkedIn Ads' app and logins keep working. Until a LinkedIn Pages login works, the connection form and the LinkedIn row on Integrations say the app needs the Community Management API, and a sign-in through an app without it says so. A scope removed later stops only the streams that need it and asks for a fresh sign-in. **Social impressions**, **Social clicks**, **Paid followers gained** and **Social engagement rate** now answer for LinkedIn Pages, and **Social comments**, **Social shares** and **Social engagements** gain it as a source.

  Upgrade: none.

- 85a4e65: New MNTN connector, in beta: streaming TV (CTV) spend, impressions, First Touch conversions and their value, view-through conversions and video plays to 25%, 50%, 75% and 100%, per campaign and day, from an advertiser's pasted Reporting API key. Clicks are read only when MNTN offers them to the advertiser and are otherwise unknown, never 0; clicks and the click rates aren't offered for MNTN until a real account shows what its clicks count (ADR 0051).

  Upgrade: none.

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
- Updated dependencies [d09f22e]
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
  - @backcast/warehouse@0.18.0
  - @backcast/db@0.18.0
  - @backcast/core@0.18.0

## 0.17.0

### Minor Changes

- a498410: Blends become custom metrics (ADR 0045). Migration 0093 copies each blend into a custom metric of the same key and name, across its sources (`metric.<key>`): a sum adds its parts, a ratio divides its sums times its multiplier, a calculated blend keeps its steps. Saved reports, report versions and templates, targets and custom metrics that read `blend.<key>` are rewritten to `metric.<key>`, and the blend tables go. The Blends section of the Fields page, the blend mark, a blend's parts under its number and beside it in CSV files, `blend.` keys, `meta.blends`, the rows' `parts`, MCP's `blends` and a target's `blend`, and the assistant's "blend not named" check are gone. A target on efforts across platforms still shows each platform's part, with no blend mark. Removed exports: the blend schemas of `@backcast/core` (`Blend`, `BlendDefinition`, `isBlendKey`, `QueryBlend`, `ToolBlend` and the rest), the blend helpers of `@backcast/db`, and `checkBlend`, `checkBlendDefinition` and `queryBlendedMetrics` of `@backcast/semantic`.

  Upgrade: blends are custom metrics now, asked for as `metric.<key>` instead of `blend.<key>`. Saved reports, targets and templates are rewritten for you; change saved API calls, MCP prompts and dashboards outside Backcast that ask for `blend.` keys or read `meta.blends` or `parts`. A blend's change log becomes one entry, as it stands. Back up before you upgrade: the down migration brings the blend tables back empty.

- b2947a5: A custom metric may read any sources your team picks (ADR 0045). The builder saves a custom metric whatever it reads: one of one source is still asked for as `metric.<key>@<source>`, and one of several as `metric.<key>`, with no source. There's no "it will be a blend" notice or **Save blend** button any more. In the query API, `meta.metrics` gives each custom metric's `source` (null across sources) and `sources`, every source it reads; one that adds more than one ad platform's own conversions carries `attribution_overlap`. Targets can be set on one. The demo's **Paid cost per order** is now a custom metric.
- 062ffc5: Metric templates on the Fields page. **Templates**, beside **New metric**, lists common metrics (ROAS, MER, CAC, CPA, CPC, CPM, CTR, cost per lead and total ad spend; AOV, new customer revenue share, returning customer rate, revenue per session and conversion rate; Klaviyo's revenue per recipient, click rate and placed order rate), one variant per source and named by it, such as **ROAS (Shopify sales)** and **ROAS (GA4 sales)**. Pick one, tick the ad platforms it adds up, and save it as your own custom metric, stored as its formula and yours to rename, edit or archive. Backcast never adds or suggests one on its own; one whose sources the brand lacks says what to connect.
- 31cad81: Lookups, custom metrics and the fields a team picks from its sources are always on: `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` are gone, with `lookupTablesEnabled`, `customMetricsEnabled` and `sourceFieldsEnabled` in `@backcast/core` (ADR 0043, 0044). An install that set one to `off` now shows, answers and syncs what it had turned off; what was saved while it was off is kept and comes back as it was.

  Upgrade: the switches no longer exist. Self-hosters: remove `BACKCAST_LOOKUP_TABLES`, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS` from your environment if you set them; they're ignored, and nothing turns these features off.

- f5aee50: No move to sources and no blend offers (ADR 0045). Backcast no longer rewrites saved reports, templates, Dashboards and targets to sources (neither as the web app starts nor when a report is opened, restored or made from a template), and offers no ready-made blends: none at brand setup, on the Overview, on the Fields page or in place of a total. Migration 0092 drops the offers and the record of brands moved. A module that still names a metric without its source says "Pick a metric", naming it. A target's change log and Backcast's own history entries stay. Removed: `offerReadyMadeBlends`, `BLEND_TEMPLATES` and the other ready-made blend exports of `@backcast/semantic`, the offer helpers of `@backcast/db`, `pointTargetsAt` and `linkProviders` of `@backcast/goals`, and `migrateDefinition` and the rest of `@backcast/reporting`'s migrate module.

  Upgrade: nothing moves saved reports, targets or templates to sources any more. A module or target still on a metric without its source (`spend`) shows "Pick a metric" or isn't measured (`source_required`) until someone picks the metric on its source, or a custom metric your team builds over several sources. Open blend offers are dropped.

- bcae581: The query API's answer gains `meta.picked_dimensions` (ADR 0044): each picked dimension a query used, in `group_by`, `filter` or through a field, lookup or custom metric's filter, on each connection that read it, with the platform's id and label, the other dimensions its pick lands it with, its status, cadence and since when the platform dropped it. Additive: `meta.picked_fields` still lists picked metrics only.
- 6955e12: Metrics by source for everyone (ADR 0042, step 9). Backcast never adds two sources together on its own: every metric reads one source, named in its key (`spend@meta-ads`, `revenue@shopify`), and the only numbers across sources are custom metrics your team builds or picks from a template on the Fields page (ADR 0045). `BACKCAST_SOURCED_METRICS` is gone.

  **For API key holders:** `/v1` isn't published yet (releases are 0.x), so this changes without a new version. A query with a metric key that names no source, such as `spend`, is now refused: `400 source_required`, with `sources` listing the keys the brand has for each one, such as `{ "spend": ["spend@google-ads", "spend@meta-ads"] }`. Ask for each metric on its source, or for a custom metric (`metric.<key>`). `revenue_scope` is ignored for this release and then removed: the source says whose revenue it is. MCP's `query_metrics` refuses the same way, and `list_metrics` without a `brand_id` says every key needs a source and a brand.

  Targets on efforts keep their bare keys, which mean the efforts' own campaigns across their platforms; they're never refused.

  Upgrade: bare metric keys are refused. Self-hosters: remove `BACKCAST_SOURCED_METRICS` from your environment (it's ignored). Saved reports and targets on a metric without its source show "Pick a metric" or aren't measured (`source_required`) until someone picks the metric on its source or a custom metric. API and MCP users: every key in `POST /v1/query` and `query_metrics` must name its source (`spend@meta-ads`) or be a custom metric (`metric.<key>`); a bare key is a `400` with the code `source_required` and, in `sources`, the keys to ask for instead. Call `list_metrics` with a `brand_id` for each brand's keys. Saved calls, scripts and dashboards outside Backcast that send bare keys must be changed before you upgrade.

### Patch Changes

- 2b91c4f: A picked metric (ADR 0044) grouped by a dimension now answers no value, not 0, for a group or day with none of its rows: a table of a custom event's value by form showed "(not set)" as $0.00. Standard metrics keep their rule that a day the source reported is 0 where a group has none of its rows.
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
  - @backcast/warehouse@0.17.0

## 0.16.0

### Minor Changes

- 5982125: Blends have a unit (ADR 0044, Stack B step 4): migration 0088 adds it, fills it in for existing blends from their parts (a sum is its parts' unit; a ratio times 100 a percent; an amount over anything else an amount; any other ratio a plain ratio), and requires it of a calculated blend. The semantic layer's blend check works it out where it can and takes the team's choice for a quotient or product. `meta.blends` gives each blend's `unit`, and a change of unit is in the blend's change log.

  Upgrade: none

- 9101414: Calculated blends (ADR 0044, Stack B step 3): a blend can now be built from a custom metric's filtered and calculated steps over any metric of more than one source, rates, blends and custom metrics included. `checkBlendDefinition` checks one on save as a custom metric is checked (loops through custom metrics and blends, units, rates, numbers, filters), and refuses one that reads a single source, which is a custom metric. Its parts are the metrics its own steps read, each answered under the filters above it, beside its value. A blend that another blend reads can't be deleted, only archived.

  Upgrade: none

- 6048eaa: The Fields page's metric builder (ADR 0044, Stack B step 4), behind `BACKCAST_CUSTOM_METRICS` with `BACKCAST_SOURCED_METRICS`: a **Custom metrics** section lists the brand's own metrics, each with its value over the last 30 days, its source, its steps in words and its change log. **New metric** filters a metric by conditions on each of its sources' dimensions, or calculates one metric with another or a number, then scales it. As it's built the server says what it saves as: a metric of its one source, or a blend the moment a second source is in it, which the builder says above **Save blend**. A calculated blend's **Edit** opens the same builder. The semantic layer gains `metricKeySources`, and `builtMetricKey` gives what a definition adds up.

  Upgrade: none

- bf21b27: Custom metrics in the semantic layer and the query API (ADR 0044, Stack B step 2), behind `BACKCAST_CUSTOM_METRICS`, off by default. With it on (and `BACKCAST_SOURCED_METRICS`), `metric.<key>@<source>` asks for one of the brand's custom metrics, beside sourced keys and blends, and `meta.metrics` describes each one asked for. A custom metric is checked when it's saved: everything it reads exists and has a source in the brand, it never reads itself however deep, units agree where they add, a rate is never added to anything, a number only multiplies or divides, and one that reads two sources is refused as a blend. Each answer adds up every metric it reads over the period first and calculates after, so a ratio is a ratio of sums; filters apply per row, as a field's rules do.

  Upgrade: none

- 3755d5f: The semantic layer reads metrics for efforts (ADR 0011, 0042): only the rows of their linked campaigns, sends and flows. An effort on one platform reads that source; one across platforms is the effort's blend, with each platform's part beside the total. Store-wide metrics (a store's sales, a site's sessions) can't be cut to an effort and answer null. Internal for now: the query API, `/v1` and MCP have no effort filter.

  Upgrade: none

- e0dd873: The Fields page picks dimensions (ADR 0043, step 1, second part), behind `BACKCAST_LOOKUP_TABLES`. A rule's condition can read any dimension a source reports, such as a page, a landing page, a UTM source or an ad group, and its value can be a field as it is. While you write it, **Resolves to** lists the dimension's values over the last 30 days on each source that has it, by that source's own measure (page views for a page, sessions for a landing page, spend for an ad dimension, net sales for a store's), one table per source, never added together.
- db9771f: Fields read any dimension (ADR 0043, step 1), behind `BACKCAST_LOOKUP_TABLES`. A custom dimension's rules can read any dimension of any source, such as `web.page` or `order.utm_source`, together with campaign fields and other fields, and a rule can answer a field's whole value as it is. A field is evaluated per row: on a source that doesn't carry a dimension, a condition on it isn't met and the next rule is tried, so each source groups by what it carries, and one carrying none of the field's reads falls to its fallback. Each metric still reads its own source; nothing is added across sources. Distinct counts and stored-period measures don't split by a field, so no one is counted twice. Fields over campaigns answer as before while the flag is off.
- fcb2fa8: Id dimensions (ADR 0043, step 2), behind `BACKCAST_LOOKUP_TABLES`: `group_by` and `filter` take `campaign_id` (every ad platform's campaign id, beside `campaign_name`), Klaviyo's `email.campaign`, `email.campaign_id`, `email.flow` and `email.flow_id`, so email metrics split at all, and Shopify's `product.id`. Each reads a column the warehouse already holds. By `email.campaign` a flow's sends are "(not set)", and by `email.flow` a campaign's, so the groups add up to the whole. With the flag off, a query by one is refused.
- 4e54342: Lookups on the Fields page (ADR 0043, step 5), behind `BACKCAST_LOOKUP_TABLES`: owners and admins make a lookup on one of the brand's sources and dimensions, then name its values in a table, by pasting two columns from a spreadsheet or importing a CSV file after a preview of what's added, renamed, unchanged and refused, merged into the list or replacing it. The list is saved whole, can be downloaded as a CSV file, and keeps a change log. Archive keeps a lookup answering reports; Delete is for one no field reads.
- 674251d: Lookups in queries (ADR 0043, step 4), behind `BACKCAST_LOOKUP_TABLES`: `group_by` and `filter` take a lookup's key, and its own source's rows are named by its entries, ignoring case and surrounding spaces, with the raw value, a fixed name or nothing for a value it has no entry for. Another source's metric answers null with `not_by_dimension`, a bare key's other platforms are left out and named, and the response lists each lookup used in `meta.lookups`, with the raw values in the answer that had no name. Every custom dimension rule changes too: "is", "is not", "is one of" and "is none of" now ignore surrounding spaces as well as case, on both sides, so a value with a stray space matches a rule typed without it. Stored-period metrics such as reach follow the same rules: another platform is left out and named.
- 2dd9e6b: Values without a name (ADR 0043, step 6), behind `BACKCAST_LOOKUP_TABLES`: a lookup's card lists what its source reported over the last 90 complete days with no entry, biggest first by the dimension's own measure, with the days each was seen and the share unnamed. Owners and admins name a value in place or download the list to fill in and import.
- e913b61: Picking a source's own fields, and reading picked dimensions in a team's own fields (ADR 0044, Stack A step 6), behind `BACKCAST_SOURCE_FIELDS`. Server actions read a source's catalog and check, save, pause and remove picks through the connection's own login, never sending credentials to the browser; a pick something reads can only be paused. A custom dimension's rule, a lookup and a custom metric's filter can read a picked dimension such as `ga4.custom_event.form_id`, which the Fields page's editor now lists among the brand's dimensions.
- 2b68136: Picked dimensions in queries (ADR 0044, Stack A step 5), behind `BACKCAST_SOURCE_FIELDS`. `group_by` and `filter` take `<provider>.<field>`, such as `ga4.custom_event.form_id`: a dimension a team picked from a source, read from the pick's own rows. That source's standard metrics the pick landed (such as `event_count@ga4`) and its picked metrics of the same family split by it; any other metric answers null with `not_by_dimension`. Picked metrics that count people now answer at each stored day, week and month, never summed across them. New warnings: `overlapping_values` says a picked dimension's values overlap for a metric, so they have no total, and `picked_dimension_missing_connection` names a connection of the source that didn't pick the dimension. The OpenAPI spec is regenerated.
- d5feecf: Picked metrics in queries (ADR 0044, Stack A step 5, first part), behind `BACKCAST_SOURCE_FIELDS` with `BACKCAST_SOURCED_METRICS`. The query API takes `field.<name>@<source>`, such as `field.all_conversions_value@google-ads`: a metric a team picked from a source, read from its own pick on that source's connections, added over days and connections with amounts converted, never added to another source's. `meta.picked_fields` says what each one is on each connection (the platform's id and label, type, unit, aggregation, status, cadence), and the `picked_field_missing` warning names one the platform no longer offers. Queries wait for the picked stream's complete day, which the worker now records. The OpenAPI spec is regenerated.
- c1577a3: A source's picked fields in reports and targets (ADR 0044, Stack A step 7), behind `BACKCAST_SOURCE_FIELDS`. The report builder lists picked metrics under their source and picked dimensions among the breakdowns and filters, and reports name both by their platform's labels. A module whose values overlap by a picked dimension shows no total row, on the page or in its CSV file, and says why; one an account left out by not picking the dimension names that account. Targets can be set on picked metrics, paced when they add up over days. The demo picks an invented GA4 quote value.

### Patch Changes

- bb49248: Queries inside one transaction now run one after another instead of together. They share one database connection, and starting a second query while the first is running is deprecated by the Postgres client (the "client.query() when the client is already executing a query" warning) and will be refused by its next major version.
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
  - @backcast/warehouse@0.16.0

## 0.15.0

### Minor Changes

- dac2484: Ready-made blends (ADR 0042, step 5): behind `BACKCAST_SOURCED_METRICS`, Backcast offers a brand total ad spend, whole-store ROAS (MER) and cost per order, built only from the sources it has, each time it gains a source. An offer is only a suggestion: it shows its parts on the Fields page and stays off until an owner or admin accepts it, which makes it the brand's own blend, or declines it.
- 4b7d7ba: Blends in the query API (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: ask for a team's blend as `blend.<key>`, a sum or a ratio of sums of sourced parts, each converted on its own day first. Every row carries the blend's `parts`, `meta.blends` describes it, and a blend of several platforms' own claims warns `attribution_overlap`. A blend is checked against the metric catalog before it's stored.
- 1b9ca86: Sources in query answers (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: `meta.sources` names each source a sourced query read and its connections, `group_by` and `filter` take `connection`, bare keys warn `source_required` with the sourced keys the brand has for them, and a sourced key for a platform that never reports the column, such as `thruplays@google-ads`, is refused.
- b07f5cb: Sourced metric keys (ADR 0042, step 1), behind `BACKCAST_SOURCED_METRICS`, off by default: the query API takes `<metric>@<source>`, such as `spend@meta-ads` or `custom.offline_leads@<connection id>`, and reads each source on its own, never adding two.
- 124b783: The Overview and the starters read the brand's sources (ADR 0042, step 6), behind `BACKCAST_SOURCED_METRICS`: one-source numbers as before, a key number and a campaigns table per platform where there are several, and the ready-made blends offered on the Overview, each with its parts, until the team accepts one. A Dashboard nobody edited follows the sources the brand gains and the blends it accepts.
- 2a2f340: Targets read one source or a team's blend (ADR 0042, step 7), behind `BACKCAST_SOURCED_METRICS`. A new target picks a metric under the source it reads, or a blend, and says so ("spend from Meta Ads"); a blend's target is marked **Blend** and lists each part's value. A target set before on a metric that adds several sources together isn't measured, and says which sources it added, until the team sets one on a source or a blend. MCP's `target_pacing` gives that as `source_required`.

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
  - @backcast/warehouse@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [406d3f1]
- Updated dependencies [7c30bcb]
- Updated dependencies [ffb330a]
- Updated dependencies [409e25e]
- Updated dependencies [b62c06b]
- Updated dependencies [7b87162]
- Updated dependencies [290c3f5]
  - @backcast/core@0.14.0
  - @backcast/db@0.14.0
  - @backcast/warehouse@0.14.0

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

- 796d129: A brand chooses which Google Ads conversion actions count as its **Ad leads**, on its **Conversions** page beside its purchase actions (ADR 0032). Migration 0062 stores the choice. **Ad leads** and **Cost per ad lead** add Google's chosen actions to Meta's and LinkedIn's lead forms, with Google's spend. Until a brand chooses, Google adds no ad leads.
- 1993eb6: The metric catalog gains numbers the platforms already report, read from data Backcast already loads, with no setup (ADR 0032):

  - From the ad platforms: **Ad conversions** and **Ad conversion value** (Google Ads' conversions plus Meta's and TikTok's purchases), **Cost per ad conversion**, **Ad conversion rate**, **Ad conversion ROAS**, **Ad leads** (Meta's and LinkedIn's lead form actions), **Cost per ad lead**, and Meta's **Link clicks**, **Post engagements** and **Appointments scheduled**. Rates count only the spend and clicks of the platforms that report the metric. Ad conversions, their value and ad leads that add up more than one platform's claims in a row warn `attribution_overlap` (LinkedIn's own form fills never overlap).
  - From GA4: **Engaged sessions**, **Site engagement rate**, **Key events** and **Site revenue (GA4)**.
  - From Search Console: **Average search position**, weighted by impressions, where lower is better.
  - From Klaviyo: **Email recipients**, **Email bounces**, **Email bounce rate**, **Email conversions** and **Email conversion value**.

  Breakdowns are stricter about 0, for every metric: a campaign on a platform that doesn't report a metric, or on an account that didn't report that day, has no data for it rather than 0, and a campaign filter that matches nothing in the range is no data, where it was 0. A table that reads only some platforms waits only for those platforms' syncs.

  The intermediate behind average search position is answered by the API but left out of the metric lists in the report builder, targets and the MCP server.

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
- 53a12ab: New Shopify metrics: taxes, shipping, total sales, units sold, units returned, net units sold and units per order (ADR 0034). They're read from the sales lines already loaded, so no resync is needed. Taxes and shipping net out returns. Total sales is net sales plus shipping, duties, fees and taxes, as Shopify's sales report counts it.
- 1993eb6: A YouTube connector, and organic social reporting (ADR 0022). Connect a YouTube channel by signing in with Google through one of the workspace's Google clients and picking the channel, or by pasting a client and refresh token. YouTube is listed under Apps beside the other Google connectors, and its docs page covers setup and what it loads. For one channel, it reads:

  - daily views, watch minutes, likes, comments, shares, and subscribers gained and lost, in Pacific days, restated for 60 days;
  - each day's top 200 videos, with titles, formats (video, Short or live) and lengths, and an `(other)` row for the rest of the day;
  - each day's views and watch time by traffic source and content type, restated for 60 days;
  - the channel's subscriber and public video counts, as read each day.

  The data lands in new organic social tables that every organic social source will share (migrations 0071 and 0072): accounts, posts, each account's daily totals, a daily breakdown by post that still adds up to the totals, traffic sources, and a daily snapshot of follower and post counts. A figure a platform doesn't report is empty, never 0.

  New metrics: social impressions, video views, watch time, clicks, likes, comments, shares and engagements; follower gains, paid gains, losses and net change; and the follower count, which adds up each account's latest count in the period. Average view duration and social engagement rate count only the rows that report both their parts. A value that includes YouTube's rounded subscriber count carries a `rounded_count` warning. Video views, watch time and average view duration split by the new `social.traffic_source` and `social.content_type` dimensions.

  The demo workspace has a YouTube channel: a year of long-form videos, Shorts and live tastings, with traffic sources, each day adding up exactly to the channel, and a rounded subscriber count.

### Patch Changes

- 7bb4a87: The docs have a metric reference, generated from the metric catalog by `pnpm metric-docs`: every metric's key, unit, default direction, how it's calculated, the connectors that feed it, the dimensions it splits by and its caveats, grouped by area. A test fails when the committed pages differ from what the catalog generates.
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
- Updated dependencies [a5d3994]
- Updated dependencies [bf88b41]
- Updated dependencies [796d129]
- Updated dependencies [5e0337c]
- Updated dependencies [d57c9a2]
- Updated dependencies [a0f085a]
- Updated dependencies [8e5fac0]
- Updated dependencies [3b44f04]
- Updated dependencies [ddad6d3]
- Updated dependencies [a57657c]
- Updated dependencies [c277224]
- Updated dependencies [65aaf1a]
- Updated dependencies [1993eb6]
  - @backcast/db@0.13.0
  - @backcast/warehouse@0.13.0
  - @backcast/core@0.13.0

## 0.12.0

### Minor Changes

- 7c4c407: A HubSpot connector (ADR 0022), connected with a HubSpot service key or a private app's access token. It reads new contacts per day by lifecycle stage and original source, as counts with no contact data; and deals as records, replaced whole when they change and removed when HubSpot archives them. Marketing emails aren't loaded yet (#104). A HubSpot connection counts the brand's reporting days. New catalog metrics: `crm_contacts`, `deals_created`, `pipeline_created`, `deals_won`, `deals_lost`, `deals_closed`, `won_revenue`, `won_deals_with_amount`, `deal_win_rate` and `average_deal_size`. Migration 0042 adds `wh.crm_contact_daily`, `wh.crm_deals` and `wh.crm_pipelines`, and the `hubspot` platform app kind. A group-restated warehouse mapping can now upsert names into a dimension table, as window mappings do. See "HubSpot" in the connector docs.

### Patch Changes

- Updated dependencies [b325694]
- Updated dependencies [98bb177]
- Updated dependencies [7c4c407]
- Updated dependencies [282735f]
  - @backcast/db@0.12.0
  - @backcast/warehouse@0.12.0
  - @backcast/core@0.12.0

## 0.11.0

### Minor Changes

- 2211eb7: Add the Choozle connector: daily programmatic campaign spend, impressions and clicks per account,
  summed exactly from Choozle's ad groups and loaded into the same ad tables as the other ad
  platforms, with conversions per pixel, post-click and post-view. Connect by pasting an API
  profile's email and secret key, then pick its accounts. Every Choozle campaign becomes an effort
  after its sync, on the Other channel for now.
- 2723f17: A query over whole calendar months compares with whole calendar months: `previous_period` with the same number of months just before (October against September, not August 31 to September 30), and `previous_year` with the same months a year earlier. Other ranges still compare by days.

  Upgrade: none. Saved comparisons of whole months now show the calendar month before.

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
- 0605047: Say when data retention removed the data (ADR 0025). With `BACKCAST_WH_RETENTION_MONTHS` set, a query whose range starts before the first day kept carries an additive `data_retention` warning (`months`, `removed_before`) in the API, MCP and the AI. Dashboards, reports, the report builder's tables and charts say "Removed by the data retention setting (N months)" instead of "No data" for a period entirely past the limit, with a note when a range reaches back past it. A target whose period is entirely past the limit says the same, and one partly past isn't judged, saying which days were removed (`data_retention` in MCP's `target_pacing`, with `retention_months` and `removed_before`).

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
- Updated dependencies [0605047]
- Updated dependencies [bbdd92e]
- Updated dependencies [4317a6d]
- Updated dependencies [1f3b1e1]
- Updated dependencies [3109495]
- Updated dependencies [349b9f0]
  - @backcast/db@0.11.0
  - @backcast/core@0.11.0
  - @backcast/warehouse@0.11.0

## 0.10.0

### Minor Changes

- 95b4a4f: A Google Merchant Center connector (ADR 0022). It reads free listing and Shopping performance from the Merchant API, by day, marketing method and customer country, and per product with each product's catalogue attributes. New catalog metrics read free listings only, so they never double Google Ads' Shopping clicks: `listing_impressions`, `listing_clicks`, `listing_conversions`, `listing_conversion_value`, `listing_ctr` and `listing_conversion_rate`. Connect it by signing in through a Google client, or by pasting one. An advanced account lists its sub-accounts in its place. When the Google client's Cloud project isn't registered with the Merchant API yet, Backcast says so instead of asking you to sign in again. Migration 0041 adds `wh.merchant_products`, `wh.merchant_performance_daily` and `wh.merchant_product_daily`. See "Google Merchant Center" in the connector docs.
- eb9a340: The query API groups and filters by two built-in breakdowns every brand has, `platform` and
  `campaign_name`, beside custom dimensions, and `filter` also takes a list of up to five filters on
  different dimensions, all of which must match (ADR 0019). Both are additive: a request that worked
  before means the same.
- c15f87f: Add the TikTok Ads connector: daily campaign spend, impressions, clicks and conversions per
  advertiser, loaded into the same ad tables as Google Ads and Meta. Workspaces can add TikTok apps
  under Apps and connect advertisers by signing in with TikTok or pasting a token, then pick them
  from the account picker. Every TikTok campaign becomes an effort after its sync, and TikTok's
  website purchases can be chosen as the brand's purchases.

### Patch Changes

- 0fb38fc: An MCP server at `/mcp` (ADR 0021). Claude and other MCP clients can read a workspace's brands, metric catalog, custom metrics, custom dimensions, metrics (the same answers as `POST /v1/query`), target pacing, engagements, efforts and sync status, using an existing API key as a Bearer token. Keys keep their scope: a key for one brand reads only that brand, and internal targets reach only keys made to see them. Every tool only reads, keeps working in a read-only workspace, and marks the text in its results as data. The tools' inputs and outputs are Zod schemas in `@backcast/core`. See "Connect Claude and other MCP clients" in the docs.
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
  - @backcast/core@0.10.0
  - @backcast/db@0.10.0
  - @backcast/warehouse@0.10.0

## 0.9.0

### Minor Changes

- 3885862: Show which sheets and CSV files feed each custom metric, and warn when one is summed across more than one. A sheet or CSV connection's card lists the custom metrics it **Feeds** and which other connections each is summed with. The query API adds `meta.custom_metrics` (each custom metric asked for, with the connections in reports that feed it) and a `custom_metric_mixed_sources` warning when a custom metric adds up rows from more than one connection, since custom metrics have no unit yet and the sheets' currencies or units may differ.

### Patch Changes

- Updated dependencies [3885862]
- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/core@0.9.0
  - @backcast/db@0.9.0
  - @backcast/warehouse@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [85964db]
- Updated dependencies [f465b38]
  - @backcast/warehouse@0.8.0
  - @backcast/core@0.8.0
  - @backcast/db@0.8.0

## 0.7.0

### Minor Changes

- c074482: A connected sheet's number columns load into the warehouse as custom metrics (`custom.<header>`), which the query API reads (ADR 0015, migration 0032).

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0
  - @backcast/warehouse@0.7.0
  - @backcast/core@0.7.0

## 0.6.0

### Minor Changes

- 17da177: Each brand has a **Conversions** tab: for a month, every Google Ads and Meta conversion action with its category, count, share and value, a check that Google's actions add up to its own conversions total, and Meta's overlapping types listed apart so nothing is counted twice.
- 0b7f4bf: `POST /v1/query` takes `group_by` and `filter` to split or filter by one of the brand's custom fields (ADR 0014). Grouped rows carry `dimensions`. Spend, impressions, clicks and the rates built from them split by campaign, with each rate a ratio of sums within its group; any other metric answers null with a `not_by_dimension` warning. With `compare`, both sides list the same groups in the same order.
- 7e6e3e7: Owners and admins choose which conversion actions count as a brand's purchases, on its **Conversions** tab. Attributed orders, revenue, ROAS and cost per order then count only those actions everywhere they're read: reports, targets and the API. The page warns when the choice would count the same purchases twice, for example Meta's pixel purchases beside its deduplicated total, a custom conversion beside the event it's built on, or two Google Ads purchase actions on one account. A query that adds up attributed purchases from more than one ad platform carries a new `attribution_overlap` warning.

### Patch Changes

- Updated dependencies [3ef0344]
- Updated dependencies [7db4851]
- Updated dependencies [0b7f4bf]
- Updated dependencies [ab222c2]
- Updated dependencies [15213da]
- Updated dependencies [409ee1d]
- Updated dependencies [4927ea3]
- Updated dependencies [7e6e3e7]
- Updated dependencies [6a350a1]
- Updated dependencies [0688124]
- Updated dependencies [3d3d8c1]
- Updated dependencies [1cc8b53]
  - @backcast/db@0.6.0
  - @backcast/core@0.6.0
  - @backcast/warehouse@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [25934c4]
- Updated dependencies [217cfd1]
- Updated dependencies [e37e448]
- Updated dependencies [e4d8bac]
- Updated dependencies [aa1bdc0]
  - @backcast/db@0.5.0
  - @backcast/warehouse@0.5.0
  - @backcast/core@0.5.0

## 0.4.0

### Minor Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- bd9baba: Report Shopify revenue as net or gross. A new `revenue_basis` (`net` by default, or `gross` for Shopify's gross sales, before discounts and returns) applies to whole-store revenue and every rate built on it, such as AOV and ROAS. New catalog inputs `gross_sales`, `discounts` and `returns` are signed as Shopify reports them, so gross + discounts + returns = net.
- 16394ba: Each brand chooses which Google Analytics key events count as its leads, on its Settings page: tick the ones its GA4 reported in the last 90 days, or type names it hasn't reported yet. Leads, and cost per lead, are then the sum of those key events everywhere (ADR 0013, amending 0009). With none chosen, leads still has no source and says so. Migration 0019 adds `brands.lead_events`; `listKeyEvents` lists the key events a brand's GA4 reported.
- bd9baba: Metric direction is now `up`, `down` or `neutral` (it was `gte` or `lte`), and spend is neutral: whether more spend is good depends on the brand. Overview tiles show a neutral metric's change as "up" or "down", without calling it better or worse. The catalog's direction is a default; views, reports and targets will be able to choose their own.
- bd9baba: Bind whole-store revenue to Shopify net sales: product sale lines, after discounts and before tax, with returns and cancellations netted on the day they happen. Revenue, AOV, ROAS and every rate built on whole-store revenue now have a source.
- bd9baba: `POST /v1/query` takes `targets: true` and returns the targets set for the asked metrics on the brand's engagements and efforts that run during the asked days, with every value in force then. What an API key may see is fixed when it's made: shared targets only by default, so its answers never carry internal ones; a key made for internal use also gets internal targets (ADR 0011).

### Patch Changes

- Updated dependencies [31fe64a]
- Updated dependencies [cca33f5]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [31fe64a]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [16394ba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
- Updated dependencies [bd9baba]
  - @backcast/core@0.4.0
  - @backcast/db@0.4.0
  - @backcast/warehouse@0.4.0

## 0.3.0

### Minor Changes

- e50eb96: Queries now stop where the syncs feeding them have synced through: `complete_through` is the earlier of yesterday in the client's zone and the oldest `sync_state.complete_through` among the enabled, in-report streams that land the tables the query reads. Each stream that holds a query back is a new `sync_behind` warning.
- f24f2d8: Add the query API's request and response schemas (`QueryRequest`, `QueryResponse`) in `@backcast/core`, and `runQuery` in `@backcast/semantic`, which answers a request in that shape. Values are decimal strings. `compare` adds `compare_rows` that line up with `rows`, period for period and day for day: each period moved back by the days reported, or to the same dates a year earlier. Their warnings come separately, in `compare_warnings`. The `/v1/query` route that serves it comes next.
- fa78e63: Read catalog metrics for one client from the warehouse (ADR 0009): `queryMetrics` sums the client's connections in reports, converts amounts to the client's currency on each day's rate (direct, inverse or across a shared base), and aggregates by day, Monday week, month or total through the last finished day in the client's time zone, with rates as ratios of sums. A day the source reported with nothing matching is 0; a day with no rows is null. Inputs without a binding yet (leads, attributed conversions, whole-store revenue) answer null with a warning, as do missing FX rates, and accounts in another time zone are flagged.

### Patch Changes

- 61adaa6: Serve `POST /v1/query`, authenticated by an API key. A client-scoped key can only name its own client. Every error comes back as an `ApiError` (new in `@backcast/core`) with a stable code: 400, 401, 403, 404, 413, 415 or 500. `QueryError` now says when a client wasn't found. See `docs/api.md`.
- 6910cac: The `unbound_metric` warnings now say which binding isn't built yet, instead of pointing at open questions in ADR 0009 that its acceptance settled.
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

## 0.2.0

No changes in this release.

## 0.1.0

### Minor Changes

- 657579f: Add the metric catalog and exact, ratio-of-sums aggregation over daily values.
