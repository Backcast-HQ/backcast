# @backcast/ui

## 0.24.0

### Patch Changes

- 0cd5ee7: A message that comes up under a pointer that isn't moving now closes by itself. It used to stay, over
  whatever button was behind it, until the pointer moved away.
- @backcast/core@0.24.0

## 0.23.0

### Patch Changes

- 1783de2: The outlines of fields and buttons are easier to see, in light and dark, and a few chart colors are
  slightly deeper.
- 2337d25: A button waiting on its answer keeps keyboard focus and refuses a second press, and a form that's
  refused moves focus to the field to fix.
- f9b9e49: A form or question that opens in place takes keyboard focus and gives it back when it closes, and
  removing something moves focus to what's beside it.
- 8bb504e: Internal: the code that runs a saved report and puts its answers into rows and words moves out of the web app into `@backcast/report-run`, so the worker can use it. Nothing changes on any page.
- e1843ed: A share link opened with `?print=1` is laid out for a renderer to print: every page in order, in light colors, with the brand's logo and no controls, and `data-ready="true"` on the page's body once every chart has drawn. It also loads at the web app's address inside your own network when the public address is https. A chart whose code can't load now says so instead of staying blank.
- 25144e3: The message that says something was done has a close button, stays while the pointer or keyboard
  focus is on it, and shows beside others instead of replacing them. An open dialog no longer hides it,
  and it never covers the assistant's button or the control you're on. It can say something didn't work,
  too: that one stays until it's closed.
- Updated dependencies [eeb4712]
- Updated dependencies [e2dad9c]
- Updated dependencies [8bb504e]
- Updated dependencies [cad34a6]
  - @backcast/core@0.23.0

## 0.22.0

No changes in this release.

## 0.21.0

No changes in this release.

## 0.20.0

No changes in this release.

## 0.19.0

### Minor Changes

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

## 0.18.0

No changes in this release.

## 0.17.0

### Patch Changes

- 484b533: Field templates on the Fields page. **Field templates**, beside **New field**, lists starting rules for Channel, Funnel stage and Campaign type. **Use** opens the field editor with the rules filled in and the preview showing what they make of your campaigns; change them to fit your campaign names and save it as your own field. Backcast never adds one on its own. A dialog opened from inside another no longer closes the one beneath it when it closes.

## 0.16.0

No changes in this release.

## 0.15.0

No changes in this release.

## 0.14.0

No changes in this release.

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

- c272583: GA4 loads and reports much more of a property's data (ADR 0033).

  The sessions report adds new users, events, add-to-carts, checkouts, purchases, purchase revenue and event value, and five new streams split the same sessions by campaign, by device and new or returning, by landing page, by page and by event name. Paths are stored without query strings, and pages and landing pages keep each day's 2,000 biggest, with the rest folded into one row. Migration 0063 adds the columns and tables, with row level security, and has every GA4 connection load its last year of sessions again so the new columns have history.

  New metrics: new users, events, add-to-carts, checkouts, site purchases, purchase revenue and event value, with bounce rate, average engagement time per session, views and events per session, add-to-cart, checkout, site conversion and cart-to-purchase rates, average purchase value, revenue per session and new user share. Funnel rates count only sessions on rows that report the funnel, so days loaded before this release don't pull them down. Times show as minutes and seconds.

  Queries and reports group and filter by `web.campaign`, `web.device`, `web.new_vs_returning`, `web.landing_page`, `web.page` and `web.event_name`, read only when a query asks for them. A filter value, in a query, a report module or a report control, can now be up to 500 characters, for long page paths. The demo store has all of it.

- 8e5fac0: Reports by country and region (ADR 0031). Backcast now records where sessions, orders and sales happened, at state or province level and never finer:

  - GA4 adds a stream of sessions by country, region and channel group.
  - Shopify keeps each order's country and state or province, from its shipping address or else its billing address, on the order and every sale line (migration 0061). A shop that hasn't given the app access to addresses still loads its orders, without a place.

  Queries group and filter by `geo.country` and `geo.region`: GA4 metrics (all but leads), and Shopify orders, sales and AOV by each order's place. Other metrics answer null with `not_by_dimension`. The report builder offers both as breakdowns, and reports show a country by its name.

  A report chart by country or by state or region can be drawn as a map: one metric shaded on the world by country or on US states, with the largest places listed under it and every place in a table. The outlines (US Census Bureau and Natural Earth, public domain) are served by Backcast itself and fetched only by a page with a map.

  The demo brand's sessions and orders are spread across every US state and a few places abroad.

- 480d422: A report's bars by platform, campaign or a field can show up to four metrics in one unit, side by side or stacked, across or as upright columns, and a breakdown can draw as a pie with each slice's share written on it.
- 1479048: A report chart can be a combo: two to four metrics over time on one chart, some as bars and some as lines, like spend as bars with ROAS as a line. Metrics in one unit share an axis and a second unit gets the right axis, never more than two. Its colors come from the brand's chart palette, in light and dark.
- 6929e9d: A report table can sort by any column, shade its cells by value, show the change in its own column as a percent or a difference, rename its columns, and write each metric short or with set decimals.
- 8b187d5: Adds `Select` to `@backcast/ui`: a native select with the kit's chevron, clear of the right border, and the kit's focus, invalid and disabled states. Every select in the app uses it.

### Patch Changes

- 3781002: A host's `workspaceLinks` can give each link an `icon` from a fixed set (`HOST_LINK_ICONS`): account, billing, plan, help, support, docs, settings, chart, mail or external. The menu shows it before the link's label, in the style of its own items. A link without an icon, or with a name outside the set, shows as before.

## 0.12.0

### Minor Changes

- ac3a1d1: A chart's compared period is now a dashed line, so it reads as the comparison at a glance and not only by its paler colour. Charts in saved reports get a legend naming the days shown and the compared days, and the Overview chart's legend shows the dashed line too. `ChartLegend` in `@backcast/ui` draws the key.
- 15ca69a: In the report builder, a module can be dragged into place by its grip on a wide screen, with a line showing where it will land; Up and Down still reorder from the keyboard and on a phone. Adds a `grip` icon.

### Patch Changes

- 9c352eb: A count is always shown as a whole number: a count chart's axis steps by whole numbers (never 0.5 of an order), and its short form is whole below a thousand.

## 0.11.0

### Minor Changes

- 0605047: Say when data retention removed the data (ADR 0025). With `BACKCAST_WH_RETENTION_MONTHS` set, a query whose range starts before the first day kept carries an additive `data_retention` warning (`months`, `removed_before`) in the API, MCP and the AI. Dashboards, reports, the report builder's tables and charts say "Removed by the data retention setting (N months)" instead of "No data" for a period entirely past the limit, with a note when a range reaches back past it. A target whose period is entirely past the limit says the same, and one partly past isn't judged, saying which days were removed (`data_retention` in MCP's `target_pacing`, with `retention_months` and `removed_before`).

### Patch Changes

- 0e198e6: AI provider settings for the assistant (ADR 0024), under Workspace > AI. Owners and admins pick a provider (Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint, with Ollama and LM Studio presets), a model, an optional base URL and monthly token limit, and the workspace's own API key, then test the connection. The key is sealed with the workspace's key, bound to its provider and base URL, never shown again or logged; changing the provider or base URL needs the key again. Base URLs may reach your own network unless `BACKCAST_AI_PRIVATE_URLS=off`, and never a cloud metadata address. Migration 0040 adds the settings, conversation and usage tables. See "Set up the AI assistant" in the docs.

## 0.10.0

### Minor Changes

- 5d22ed7: Show a saved report, behind `BACKCAST_REPORT_BUILDER=on` (ADR 0019). A brand gains a **Reports** tab
  listing its saved reports. A report shows its tabs of key numbers, charts, tables, targets and text,
  and its controls: interactive ones as pickers applied together and kept in the link, locked ones
  as plain statements a link can't change. Targets are shared only unless the view includes internal
  ones. `LineChart` takes a `kind`: `area` (as before), `line` or `bar`.

## 0.9.0

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

### Minor Changes

- 6338633: **Make a key** on the API keys page now opens a dialog. The new key shows once in that dialog, with **Copy key** and **Done**, and is marked **New** in the list. Notices are now spruce-tinted in both themes instead of blue, so they sit on the green palette in dark mode.
- 7db4851: Backcast now tells you when a connection goes down. When a login needs someone to sign in again, or a stream fails two syncs in a row, the brand's Overview and Connections pages show a banner naming it, and the workspace's owners and admins get one email; they get one more when it's syncing again. Each owner and admin can turn the emails off for themselves under **Notifications**. Without email set up, the worker logs each alert instead.
- 08ed111: Confirmations are now a toast at the foot of the screen instead of a message left inside the form: saving a brand's name or its lead events, adding, changing or sharing a target, editing an engagement or an effort, changing efforts in bulk, and adding, editing or removing an app. A form inside a disclosure closes once it's saved. **Invite someone** on the Members page opens a dialog, which shows the new invitation link once; the invitation is then marked **New** under **Waiting to join**.

## 0.5.0

### Minor Changes

- e37e448: Invite your team. Each workspace has a Members page. Owners and admins invite someone by email as a member or admin and get a link to send them, shown once, working for 7 days, once, and only for that address. The invitation page lets them create an account, or sign in, and join. Owners change roles; owners remove anyone, admins remove members, and anyone can leave, but a workspace always keeps an owner. Sign-up is open to the first account and to addresses with an open invitation. Migration 0020 adds `invitations` (only a hash of each token is stored) and lets members of a workspace see each other's name and email there. `@backcast/db` adds `listMembers`, `setMemberRole`, `removeMember`, `createInvitation`, `listInvitations` and `revokeInvitation`, and the system database's `invitationByToken` and `acceptInvitation`. The UI kit gains a `members` icon.

## 0.4.0

### Minor Changes

- d07975f: Bring in the Confluence mark from backcasthq.com. `@backcast/ui` exports `Mark` and `Logo` (the mark beside the name) next to `Wordmark`. The app's sidebar, phone header and sign-in pages show the logo, the app and docs have a favicon and an Apple touch icon, and the docs nav shows the mark. Signed-out visitors get the icons too, so the sign-in tab isn't blank.

### Patch Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

## 0.3.0

### Minor Changes

- 344f7d9: Add the web UI foundation: Tailwind 4 with the Contour kit's tokens as CSS variables (light and dark), bundled Schibsted Grotesk, Inter and IBM Plex Mono, and the first shared components in `@backcast/ui` (`Button`, `Card`, `Badge`, `Icon`, `Wordmark`). The app gets its shell: a sidebar from 1024 px, and on phones a top bar with a menu that opens as a modal panel. A light and dark toggle remembers the choice and otherwise follows the system setting.
- e2c999f: Add the single-client Overview: KPI tiles for revenue, orders, average order value, sessions, spend, ROAS, cost per order and click-through rate over complete days, compared with the previous period or the same days last year, and a chart of the chosen metric with a table of the same numbers. It reads through the semantic layer in process, says which metrics have no source yet, and shows the currency, time zone and last complete day. `@backcast/ui` adds `LineChart` (ECharts, themed from CSS variables) and `formatValue`, `relativeChange` and `formatChange`.
- 11f5b5d: Add sign-in and sign-up pages (email and password, on Better Auth) and a session guard for the app. Signed-out visitors to any app page go to sign-in and come back to the page they asked for. The first account sets up the install; after that, sign-up explains that it's by invitation. The menu shows who is signed in and has a sign-out button. `createAuth` takes `plugins` (the web app passes Better Auth's `nextCookies` so server actions set the session cookie), and `@backcast/ui` gains `Input`, `Field` and `Alert`.

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
