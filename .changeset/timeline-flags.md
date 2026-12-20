---
"@backcast/db": minor
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
"@backcast/ai": minor
"@backcast/docs": patch
"@backcast/warehouse": minor
"@backcast/connector-google-ads": minor
"@backcast/connector-meta-ads": minor
"@backcast/connector-tiktok-ads": minor
"@backcast/reporting": minor
---

Timeline flags (ADR 0053), part one: a brand's notes. A new table, `brand_notes` (migration 0108),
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
