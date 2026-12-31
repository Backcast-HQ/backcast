# @backcast/connector-google-ads

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [25c5278]
  - @backcast/connectors-sdk@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0

## 0.21.0

### Patch Changes

- @backcast/connectors-sdk@0.21.0

## 0.20.0

### Minor Changes

- 8ee1e7e: Google Ads campaign changes no longer go missing when the login can't read the account's change
  history (ADR 0053). A new `settings_snapshot` stream reads each campaign's status, daily budget
  (only a daily one), and each ad group's status, every 6 hours. Backcast
  compares one day's with the day before's only while the change history is refused, as it does for
  Meta, so a connection never gets both, and each change is flagged "on or before" the day it was
  seen. The query API's `change_log_unavailable` warning now says `fallback: snapshot` for Google.

  Upgrade: none.

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0

## 0.19.0

### Minor Changes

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

- @backcast/connectors-sdk@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
  - @backcast/connectors-sdk@0.18.0

## 0.17.0

### Patch Changes

- @backcast/connectors-sdk@0.17.0

## 0.16.0

### Minor Changes

- 78ada0b: Google Ads implements the connector SDK's `fields` capability (ADR 0044, Stack A step 4), behind `BACKCAST_SOURCE_FIELDS`. Its catalog is Google's own, from the Google Ads API's field service: every segment and metric of the campaign resource and the campaign and ad group attributes, with rates not offered. Picks are checked against each field's `selectable_with`. A picked segment or attribute lands with the core measures Google reports by it (only the conversion columns by conversion action), a picked metric lands by campaign or ad group, and unique users land per week and month. Fields Google no longer lists are skipped.

### Patch Changes

- a09cf1f: A field family's standard metrics name the catalog key they land as (ADR 0044, Stack A step 5): `FamilyMetric.key`, such as `event_count` for GA4's `eventCount` or `spend` for Google Ads' `metrics.cost_micros`, filled in for GA4 and Google Ads, with `familyMetricKeys` to map a family's. Migration 0090 stores that map on each dimension pick (`connection_field_picks.family_metrics`), written by `saveFieldPick`, so a query can group a standard metric by a picked dimension. Nothing reads it yet.
- Updated dependencies [a09cf1f]
- Updated dependencies [41d7329]
  - @backcast/connectors-sdk@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [572b319]
  - @backcast/connectors-sdk@0.15.0

## 0.14.0

### Patch Changes

- @backcast/connectors-sdk@0.14.0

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

- 08229ec: Google Ads no longer uses developer tokens, which Google retired on September 9, 2026. Backcast never sends one, even from a login saved with one, and the connector's credentials no longer include one. Migration 0069 deletes the developer tokens still stored under Apps and makes every platform app's client ID required; the Apps page no longer lists developer tokens.

  Google Ads access now comes from the access level of the Google Cloud project behind your Google client. A project with only Test access (`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`) now fails with a message saying the project needs Explorer, Basic or Standard access, with a link to Google's access levels page, and connecting through such a project says so instead of listing no accounts. The Add a Google client dialog and the docs explain access levels per Cloud project.

### Patch Changes

- Updated dependencies [3b9cc7c]
- Updated dependencies [74b724a]
  - @backcast/connectors-sdk@0.13.0

## 0.12.0

### Patch Changes

- @backcast/connectors-sdk@0.12.0

## 0.11.0

### Patch Changes

- @backcast/connectors-sdk@0.11.0

## 0.10.0

### Patch Changes

- @backcast/connectors-sdk@0.10.0

## 0.9.0

### Patch Changes

- @backcast/connectors-sdk@0.9.0

## 0.8.0

### Patch Changes

- @backcast/connectors-sdk@0.8.0

## 0.7.0

### Patch Changes

- @backcast/connectors-sdk@0.7.0

## 0.6.0

### Minor Changes

- 409ee1d: Google OAuth clients are workspace apps now, like Meta and Shopify apps: add any number under **Apps**, and connect Google Ads, GA4 and Search Console through any of them. The server's own Google client (`BACKCAST_GOOGLE_CLIENT_ID`) is still used for signing in to Backcast and is offered for connecting after the workspace's own clients, so nothing changes for installs that set it. Migration `0025_google_clients` allows the new kind.

  Google Ads no longer asks for a developer token. Google retired them on September 9, 2026: API access belongs to the OAuth client's Cloud project, and the API ignores the header. The connector sends a token only for older logins that have one, the paste form drops the field, and the Apps page no longer offers developer tokens (any already added stay stored, unused).

### Patch Changes

- @backcast/connectors-sdk@0.6.0

## 0.5.0

### Patch Changes

- @backcast/connectors-sdk@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [31fe64a]
  - @backcast/connectors-sdk@0.4.0

## 0.3.0

### Minor Changes

- 2a59c60: The Google Ads connector: daily campaign performance and conversions per conversion action, read through the REST API (v26) in the account's time zone and currency, with micros kept exact. It refreshes its access token, identifies a login by its Google account id, lists every client account under a login's managers, falls back through a login's managers when an account is reachable only through one, and sorts Google's failures into reconnect, access denied, rate limit and spent quota.

### Patch Changes

- Updated dependencies [37f18af]
  - @backcast/connectors-sdk@0.3.0

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
