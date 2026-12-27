# 0053. Timeline flags: notes, campaign changes and creative launches on charts

- Status: Accepted (2026-12-19)
- Amends: [0004](0004-core-data-model.md) (a brand's notes), [0009](0009-semantic-layer-and-query-api.md)
  (flags beside a time series). Follows [0042](0042-never-blend-sources.md) (a flag belongs to its
  source) and [0052](0052-organic-post-performance-and-categories.md) (posts on its timeline are
  one kind of flag).
- Date: 2026-12-19

## Context

The maintainer asked, after ADR 0052:

> Maybe it would be cool to apply the categorization to ad sets as well on the paid side? Also do
> we have data on creative refreshes? And changes to campaigns? I'm thinking we could perhaps show
> performance metrics on a timeline and show little flags when changes were made? […] Like the
> annotations in Google Analytics.

GA's annotations are notes pinned to a date on its charts, so anyone reading a dip or a spike sees
"site migration" or "sale started" beside it. The ask goes further: flags Backcast can place by
itself from the data, when a campaign changed or new creative went live.

### What Backcast has today

- **Categorizing ad sets and ads already works.** A field (ADR 0014) can read any built-in column
  dimension (ADR 0043), and `ad.ad_group` (ad sets, ad groups) and `ad.ad` are column dimensions.
  A rule like "ad set name contains UGC → UGC" splits ad metrics by category today. What's missing
  is a template and a mention in the docs, not a build.
- **Creative launches can be read from the data.** `wh.ad_daily` has each ad's numbers by day, so
  the first day an ad had impressions is when it started serving, and its last day when it
  stopped. `wh.ads` keeps each ad's name, status, type and final URL as they are now, with no
  history.
- **Campaign changes aren't stored.** `wh.ad_campaigns` and `wh.ad_groups` hold each campaign and
  ad set as it is now (name, status, type). There is no budget, bid or targeting, and no history.
- **Platforms' change logs, where they exist:**
  - Google Ads: the `change_event` resource, the last 30 days, with the old and new values of what
    changed.
  - Meta: the ad account's activity log (`/act_{id}/activities`), with the kind of change and when.
  - Others vary, and some have none. To confirm per platform at build.
- **No notes.** Nothing lets a team pin text to a date.

## Decision

### 1. One flag layer, many kinds

A **flag** is a dated marker shown on time-series charts: a date (in the brand's reporting time
zone), a kind, a short label, optional detail, and what it belongs to (the brand, or one source's
connection, campaign, ad set, ad or post). Kinds:

| Kind                        | Placed by | From                                                     |
| --------------------------- | --------- | -------------------------------------------------------- |
| Note                        | A person  | Typed on the chart or a Notes list                       |
| Campaign change             | Backcast  | The platform's change log, else daily comparison (below) |
| Creative launched / stopped | Backcast  | An ad's first and last day with impressions              |
| Post published              | Backcast  | `wh.social_posts` (ADR 0052)                             |
| Effort started / ended      | Backcast  | Efforts' dates (ADR 0011)                                |

Every chart with a date axis can show flags: the channel dashboards, the Overview, efforts, and
the Posts tab. A chart shows the flags that belong to what it charts (a Meta Ads chart shows
Meta's changes and the brand's notes, never Google's), and a toggle per kind hides them. Several
flags on one day collapse into one marker with a count; tapping it lists them. At 375px the
markers sit under the axis as a row of dots.

### 2. Notes

`brand_notes`: workspace, brand, date (or a date range for something like a sale), text (up to 500
characters), optional scope (a connection or campaign), who wrote it and when, edited and deleted
with a change log. Notes are internal by default. A note marked **shared** is shown to anyone the
brand reports to, as targets are (ADR 0011). Notes are data, never instructions to the assistant.

The assistant can read notes as context ("traffic fell on the 12th, the day of the site migration
note") and can propose a note, as a draft a person accepts.

### 3. Campaign changes

A new fact table, `wh.ad_change_events`: connection, campaign, ad set or ad, the time of the change,
a change kind (`status`, `budget`, `bid`, `targeting`, `creative`, `schedule`, `name`, `other`),
and the old and new values where the platform gives them. **No names of who made a change**: the
platform's user is personal data no report needs.

- **Where the platform has a change log**, the connector reads it each sync and keeps what it read.
  Google's log reaches back 30 days, so history before the connection starts on the first sync.
- **Where it doesn't, Backcast compares.** Each sync, the connector stores the campaign's and ad
  set's settings it can read (status, daily budget, bid strategy) in a snapshot, and a change from
  one day's snapshot to the next is a change event of the kinds it can see. It shows "changed on
  or before" because it's only as precise as the sync.
- **Without the access the change log needs**, the connector falls back to comparing, and says so.

### 4. Creative launches and refreshes

Read from `wh.ad_daily`, no new API: an ad's **first day with impressions** is a "creative
launched" flag, and its **last day**, when no impressions follow for 7 days, a "creative stopped"
flag. Several launches in one ad set on the same day are one "creative refresh" flag listing the
ads. A new metric, `ads_launched`, counts ads by their first day with impressions, so "how often do
we refresh creative" is a chart, by platform, campaign or ad set category.

### 5. Categories on the paid side

Ad set and ad categories are fields, as they are today. This ADR adds **field templates** for
common ones (Creative type: UGC, static, video; Funnel stage: prospecting, retargeting) built from
name rules, and the same assistant suggestions as ADR 0052 (drafts a person accepts). With
`ads_launched` and the flags, a team can see, for example, whether UGC ad sets lose performance
sooner after launch than static ones.

### Left out

- **Causal claims.** A flag sits beside a change in performance; Backcast never says it caused it.
- **Undoing or making changes on the platforms.** Read only.
- **Targeting details** beyond "targeting changed". The old and new audiences aren't kept.

## Consequences

- Every chart reads more like GA's: the "why" sits next to the "what".
- Connectors gain a change-log stream where the platform has one, and a settings snapshot where
  it doesn't. The settings snapshot is also what a future budget-pacing view would read.
- Flags come through the query API and MCP beside a time series (`flags` on a result, by date),
  so exports and the assistant see the same ones.
- New UI: the marker row, the day list, the Notes list and the toggles need phone and desktop
  screenshots and accessibility checks.

## Alternatives considered

- **Notes only, like GA.** Rejected as the whole answer: the changes teams care most about are
  already in the platforms' data, and typing them in by hand is what they'd forget.
- **Inferring changes from performance** (a jump in spend means a budget change). Rejected: it
  guesses. Flags come from what the platform or a person said.

## Open questions

All settled at acceptance on 2026-12-19, with the recommended answers:

1. **Notes** are internal by default, with a per-note "shared" switch.
2. **Platforms without a change log** fall back to comparing daily settings snapshots, labeled
   "changed on or before".
3. **Creative "stopped"** after 7 days without impressions.
4. **Google Ads and Meta change logs first**; the settings snapshot for the rest.
5. **Notes and campaign changes show by default**; creative and post flags show in the ad and Posts
   views, and are off on the Overview.

## Amended at build

Choices the ADR left open, made in the build.

1. **`brand_notes`** (migration 0108): `starts_on`, an optional `ends_on` (after `starts_on`, at
   most 366 days on), `body` (1 to 500 characters, trimmed), `shared` (false by default), and an
   optional scope: `connection_id`, one of the brand's own connections (a foreign key on brand and
   connection), and `campaign_id`, the platform's id of one of its campaigns, only with a
   connection. A note scoped to a connection is deleted with the connection, as its data is.
   Deleting a note marks it (`deleted_at`) so its change log, `brand_note_changes` (`created`,
   `edited` with what it said before and after, `deleted`), keeps what it said. Both behind RLS.
2. **Flags in the query API**: `flags` on the request is `true` (every kind) or a list of kinds;
   the answer's `flags` holds them by day, then kind (note, campaign change, creative refresh,
   launched, stopped, effort started, ended, post published). The kinds are `note`,
   `campaign_change`, `creative_launched`, `creative_stopped`, `creative_refresh` (several
   launches in one ad set on one day: its own kind, listing the ads in `ads`), `post_published`,
   `effort_started` and `effort_ended`. A flag's `label` is Backcast's words for what happened, or
   a note's text; what it's about is in `object` (`campaign`, `ad_group`, `ad`, `post` or
   `effort`, by the platform's id, with its name), kept apart from Backcast's words since names
   are data. At most 5,000 a query, the latest kept, with a `flags_truncated` warning.
3. **Which flags a query gets**: those of the sources its sourced keys name, and those a custom
   metric reads, on the brand's connections in reports; a `platform` or `connection` filter
   narrows them as it narrows the metrics. A note on every chart comes with every query; a note
   scoped to a connection only with a query reading that connection. The reader that decides
   which targets a query gets decides notes too: shared only, unless internal.
4. **Days**: a note's are the brand's days, and a post falls on its publish day in the brand's
   zone (as ADR 0052's post metrics count it). An effort's dates are its own (ADR 0011: the
   platform's first and last days with rows), and an effort linked to two connections read is
   flagged once.
5. **Creative flags** are on the platform's own days, as the ad rows are, not moved into the
   brand's zone. An ad's last day with impressions is a stop once 7 days without any have
   followed it by the day the answer is complete through (`meta.complete_through`), so a sync
   that's behind doesn't make stops. Several launches in one ad set on one day are one
   `creative_refresh`; an ad with no ad set is always its own launch. **The first day an
   account's ads were loaded launches nothing**, in flags and in `ads_launched` alike: an ad
   serving then may have started long before, and that day is only where the history starts.
6. **`ads_launched`** (catalog, neutral direction) reads `wh.ad_daily` like the `ad.` re-cut:
   the same platforms, splitting by the `ad.` dimensions, campaign and custom dimensions, 0 on a
   day the account reported ads but launched none.
7. **`wh.ad_change_events`** (migration 0109) is restated a change at a time, like Shopify's
   orders: each change log is a `record` stream (`change_events`) restated by `eventId`, so a read
   that finds no changes deletes nothing, and a change lands on the day it was made in the
   brand's zone at load time (`report_date`, `report_tz`), as the ADR asks. Beside the columns it
   names it keeps `precision` (`exact` from a log, `on_or_before` from comparing, with no
   `changed_at`) and `origin` (`log` or `snapshot`). A change that changed several kinds of thing
   at once (paused and renamed) is a row per kind.
8. **`wh.ad_settings_snapshot`**, a table the ADR describes but doesn't name, holds the settings
   compared: each campaign's and ad set's `status`, `daily_budget` (with its currency) and
   `bid_strategy`, per day read, from a `snapshot` stream (`settings_snapshot`) every 6 hours.
   Comparing runs after each load: a day's settings against the latest earlier day's within 31
   days, as `on_or_before` changes of kind `status`, `budget` or `bid` on the day seen (in the
   stream's own zone), rebuilt for the days loaded. 0109 also adds an index on `wh.ad_daily`
   (`workspace_id`, `connection_id`, `ad_id`, `date`) where impressions are above 0, for creative
   flags and `ads_launched`.
9. **Google Ads** reads `change_event` (never `user_email`) every 6 hours over the last 7 days, and
   backfills 29 (Google keeps 30). Kinds come from the changed resource and its changed fields;
   old and new values are kept for statuses, names, budgets (from micros) and bids (a CPC bid, or
   a bidding strategy's type). A new campaign, ad group or ad is a `status` change to `CREATED`, a
   removed one to `REMOVED`; criteria are only `targeting`, with no values.
10. **Meta Ads** reads `/act_{id}/activities` (never the actor) every 6 hours over the last 7 days,
    backfilling 90. An activity has no id of its own, so its time, type and object make one. The
    kind comes from `event_type`; `extra_data`'s old and new values are kept when they're plain
    text or whole numbers, and an audience's never.
11. **The fallback** (open question 2's principle, and ADR 0052 section 6's): a change log refused
    for want of a permission doesn't fail the stream; it lands nothing and keeps `{"denied": [...]}`
    in its cursor. Meta's and Google's `settings_snapshot` are compared only while that cursor says
    denied, so a connection never gets both, and the query API warns `change_log_unavailable` with
    its `fallback`, `snapshot` for both, which the app shows above the chart. (`none` stays in the
    warning for a later change log with no snapshot behind it.)
12. **The settings snapshot**, each by the same mapping (`settingsSnapshotMapping`), takes only
    what each platform's API gives: status, a daily budget only where it is one, and a bid type.
    - **TikTok Ads**: status, daily budget (only a daily one, `BUDGET_MODE_DAY`) and the ad
      group's `bid_type`.
    - **Google Ads**, for its fallback (item 11): each campaign's `status`, daily budget
      (`campaign_budget.amount_micros`, only when its `period` is `DAILY`), and each ad group's
      `status`, removed ones too. No bid type: Google's ad groups have none of their own (their
      bidding is the campaign's `bidding_strategy_type`), so its fallback sees no `bid` changes,
      which its change log does.
    - **Microsoft Advertising**: each campaign's `Status` and `DailyBudget` (both its budget types,
      `DailyBudgetStandard` and `DailyBudgetAccelerated`, are daily), from GetCampaignsByAccountId
      over every campaign type, and each ad group's `Status` and `BiddingScheme.Type`, from
      GetAdGroupsByCampaignId, one call per campaign (Microsoft lists ad groups only by campaign),
      none for Performance Max, which has asset groups.
    - **LinkedIn Ads**: each campaign's `status` and `dailyBudget` (in the currency it names; a
      campaign with only a `totalBudget` has none), from the `adCampaigns` search the names already
      read, every status. LinkedIn has no ad group level, so there are no ad group rows and no bid
      type.
    - **Pinterest Ads**: each campaign's `status`, and its `daily_spend_cap` as its daily budget only
      under campaign budget optimization (otherwise it's a cap on its ad groups, not a budget); each
      ad group's `status`, `budget_in_micro_currency` only when `budget_type` is `DAILY`, and
      `bid_strategy_type`. Active and paused ones only, as Pinterest lists them by default.
    - **Snapchat Ads**: each campaign's `status`, and each ad squad's `status`,
      `daily_budget_micro` and `bid_strategy`, live entities only (no `read_deleted_entities`). A
      campaign's `daily_budget_micro` is a spend cap over its ad squads, not a budget, so campaigns
      keep none.
    - **Reddit Ads**: each campaign's and ad group's `configured_status`, and `goal_value` as a
      daily budget only when `goal_type` is `DAILY_SPEND` (a campaign has one only under campaign
      budget optimization); each ad group's `bid_strategy`.
    - **Amazon Ads** (Sponsored Products, all the connector reads): each campaign's `state` and
      `budget.budget` when `budgetType` is `DAILY`, from `sp/campaigns/list`, and each ad group's
      `state`, from `sp/adGroups/list`, enabled and paused ones. No bid type: an ad group has a
      default bid amount but no strategy of its own (its campaign's `dynamicBidding`).
    - **Criteo**: each ad set's `schedule.activationStatus` and `bidding.costController` (its bid
      strategy), from `marketing-solutions/ad-sets/search`. No campaign rows: a Criteo campaign has
      no status, only a spend limit (a cap, not a budget). No budget: an ad set's `budgetAmount`
      is in the advertiser's own currency, which the API doesn't give (a connection's currency is
      the one Criteo converts its reports into), and a budget is never kept without its currency.
    - **Not built, no settings to read**: Choozle's Outbound Reporting API has only accounts and
      reports, whose rows carry no status, budget or bid; MNTN's Reporting API 3.0 offers
      performance columns only (`CampaignInfo` has an id and a name); AdRoll's connector reads the
      GraphQL reporting API, whose campaigns it knows only by id and name, and no campaign status,
      budget or bid field in it could be confirmed from the codebase. These three have no campaign
      change flags. AdRoll's campaign settings may come from its CRUD API in a later build, once
      its fields are confirmed against a real advertisable.
13. **Campaign change flags** are labeled in Backcast's words from the level and kind ("Ad set
    budget changed", "Campaign created"), with the object's current name from the names tables.
14. **The marker row** sits under each chart's axis, its markers placed at the chart's own
    category positions (an `onLayout` callback on `LineChart`, `ComboChart` and `EChart`), each a
    24-pixel tap target; markers closer than that join into one covering their days, so every
    one can be tapped at 375 px. A note over a run of days is marked on its first day. Report
    charts over time ask for `flags: true` (a change to how a module compiles, not to the report
    definition); the Posts tab reads its account's flags directly.
15. **Toggles** are per kind group (notes, campaign changes, creative, posts, efforts), shared by
    every chart of a place and kept in the browser: the Overview's own tab (the dashboard's first),
    ad views (charts whose metrics are all ad platforms'), the Posts tab, and other reports.
    Efforts' starts and ends, which the ADR's defaults don't name, follow creative: shown in ad and
    Posts views, hidden on the Overview and other reports.
16. **Who writes notes**: every member writes internal ones. Since 2026-12-27 only owners and admins
    share a note, or change or delete a shared one, as with shared targets and share links (ADR
    0020): it reaches those the brand reports to. The role is checked in the transaction that makes
    the change, and notes members shared before stay shared. Notes are written from the Notes page
    or under a chart, where a note in a marker's list can be edited or deleted too (a chart's form
    has no scope choice, so an edit keeps the note's connection); never by an operate-as session
    (ADR 0030), for the same reason. A report shows internal notes only with its "include internal"
    switch, now "Include internal targets and notes", as it does internal targets.
17. **Note drafts** (`draft_note`, a new draft kind `note` whose payload is the Notes form's input)
    are offered to the assistant and to MCP keys that may draft, as the other draft tools are: so
    for owners and admins only, though any member may write a note themselves. A draft opens on
    the Notes page (`?draft=`); its text and summary are checked for numbers.
18. **Efforts have no date-axis chart** of their own (the Efforts and engagement pages are lists),
    so their flags appear on the charts of their sources rather than on an efforts chart.
19. **Paid categories**: two field templates, `creative_type` ("Creative type": UGC, Video,
    Static, by words in the ad set's or ad's name, else the ad's own format, `ad.ad_type`; the rest
    Other) and `ad_set_funnel_stage` ("Ad set funnel stage": Retargeting or Prospecting by words in
    the ad set's name). The campaign-level `funnel_stage` template stays as it was. The
    assistant's suggestions for ad sets are a `draft_lookup` of a new lookup on `ad.ad_group` of
    the ads' source, as ADR 0052's post suggestions are on `post.id`: no new draft kind.
