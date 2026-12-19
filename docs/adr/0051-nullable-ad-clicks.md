# 0051. Ad clicks can be null for platforms that report none

- Status: Accepted (2026-12-18)
- Amends: [0002](0002-warehouse.md) (the ad fact tables' `clicks` is nullable),
  [0009](0009-semantic-layer-and-query-api.md) (the click rates pair on clicks) and
  [0035](0035-ad-platform-detail.md) (the re-cuts' `clicks` is nullable too). Follows
  [0042](0042-never-blend-sources.md) and [0045](0045-custom-metrics-replace-blends.md): every
  metric reads one source, so a click-less source is never added to another's clicks.
- Date: 2026-12-18

## Context

MNTN ([#353](https://github.com/Backcast-HQ/backcast/issues/353)) sells streaming TV (CTV) ads.
A TV screen has nothing to click, so a CTV platform's reports are built around spend,
impressions, completed views, verified site visits and conversions, with view-through results
reported apart from click results. Other CTV, audio and out-of-home platforms Backcast may connect
later have the same shape.

Every ad fact table in `wh` declares `clicks bigint not null check (clicks >= 0)`:

| Table                     | Grain                        | Defined in                  |
| ------------------------- | ---------------------------- | --------------------------- |
| `wh.ad_campaign_daily`    | campaign, day (the totals)   | `0006_wh_ads/up.sql:56`     |
| `wh.ad_group_daily`       | campaign, ad group, day      | `0065_ad_detail/up.sql:100` |
| `wh.ad_daily`             | campaign, ad, day            | `0065_ad_detail/up.sql:132` |
| `wh.ad_device_daily`      | campaign, device, day        | `0065_ad_detail/up.sql:164` |
| `wh.ad_keyword_daily`     | Google keyword, day          | `0065_ad_detail/up.sql:188` |
| `wh.ad_search_term_daily` | search term, match type, day | `0065_ad_detail/up.sql:216` |

The Drizzle schema mirrors it (`packages/db/src/schema/wh.ts`: `clicks` on `adCampaignDaily` and
in the shared `adMeasures()` of the five re-cuts, each `.notNull()`). The action tables
(`wh.ad_conversion_action_daily`, `wh.ad_detail_action_daily`, `wh.ad_device_action_daily`) and
`wh.ad_search_share_daily` carry no clicks. `link_clicks` is already nullable (ADR 0035).

A platform that reports no clicks would have to write 0. Then `clicks@mntn` answers 0, CTR answers
0% and cost per click has a zero denominator. Each says "nobody clicked", when the truth is "the
platform doesn't say". That breaks the warehouse rule that no rows means no data, not zero
(ADR 0002), and an AI narrative would happily report a 0% CTR as a finding. The email tables met
the same problem with HubSpot's conversions and solved it the same way: null means the source
doesn't report it, never 0 (ADR 0026, migration `0101_email_conversions_nullable`).

The maintainer approved making clicks nullable on December 18, 2026.

## Decision

### 1. The warehouse: `clicks` is nullable on every ad fact table

`clicks` drops `not null` on all six tables above, at every grain. The `clicks >= 0` check stays
(a null passes it). Nothing else about the tables changes: no flag column, no new table.

- **Null means the platform doesn't report clicks for that row.** It never means 0, and nothing
  in Backcast turns it into 0: not a connector mapping, not the semantic layer, not an export.
- **A reported 0 stays 0.** A platform that reports clicks and had none that day writes 0.
- **Existing providers keep writing numbers.** Google Ads, Meta, TikTok, LinkedIn, Choozle,
  Microsoft Advertising, Amazon Ads, Pinterest, Snapchat, Reddit, Criteo and AdRoll all report
  clicks; their mappings and rows don't change, and no existing row becomes null.
- A re-cut row's `clicks` is null exactly when its campaign total's is, as a re-cut never reports
  a measure its base doesn't (ADR 0002, 0035).

The Drizzle columns drop `.notNull()`, so a mapping's `clicks` is typed `number | null` and every
reader that assumed a number (the demo generator, tests) handles null or states why it can't
meet one.

### 2. The semantic layer: no value from null, never 0

**Clicks reads only rows that report it.** The `clicks` input becomes
`adInput("clicks", { reportedOnly: true })`, like `video_views` and `all_conversions` today
(`packages/semantic/src/bindings.ts`). Its binding gains `rows: clicks is not null` on the totals
and on every re-cut, so:

- A period, campaign or effort whose rows all have null clicks has **no rows** for clicks and
  returns null, the "no data" answer (ADR 0009), not 0. SQL's `sum` over only nulls is null too,
  but the binding doesn't lean on that: a binding with a `filter` coalesces to 0
  (`query.ts`, the `coalesce(sum(...) filter (...), 0)` path), and clicks must never take it.
- A day that reports clicks counts as reported; a day that doesn't, doesn't. Complete-period and
  coverage logic see only the reported days.

**A source that never reports clicks isn't a source of clicks.** `REPORTED_BY` gains a `clicks`
entry listing the providers above. A connector that writes clicks is added to it, as for every
other column some platforms report. A provider left out of the list:

- is not among `metricSources("clicks")`, so `clicks@mntn` is refused as an unknown source
  rather than always answering no data, exactly as `thruplays@google-ads` is today;
- drops out of every rate with clicks in it, because a rate's sources are those where all its
  parts are (`metricSources` in `packages/semantic/src/sources.ts`). `ctr@mntn`,
  `cost_per_click@mntn` and `ad_conversion_rate@mntn` are refused, and a starter or the Overview
  never offers them for a brand whose only ad source is MNTN (`bareKeyReads` returns none).

That is how a per-provider binding says "no clicks": by not listing the provider, not by storing
anything.

**The click rates pair on clicks.** A provider that reports clicks on some rows and not others (one
connection with clicks and one without, or a platform that added clicks mid-history) must not
divide one row set's clicks by another's impressions or spend. So, in the metric catalog:

- `ctr` (clicks over impressions) and `cost_per_click` (spend over clicks) gain
  `pairedOn: "clicks"`: both parts read only the rows that report clicks (ADR 0023's pairing).
- `ad_conversion_rate` (ad conversions over clicks) is paired on `ad_conversions` today. It pairs
  on clicks as well, so its numerator never counts conversions from rows whose clicks are null.
  `pairedOn` takes one input today; the build widens it to accept a list (here
  `["ad_conversions", "clicks"]`) rather than adding a one-off.

No other catalog metric reads `clicks`. A team's custom metric that reads `clicks@<source>` gets
the same null for unreported periods and the same refusal for a source that never reports clicks.

**Sources are never mixed, so null is never added to a number.** Under ADR 0042 and 0045 every
metric reads one source and a team's custom metric names each source it reads. There is no query
in which MNTN's null clicks sit beside Google's clicks in one sum. A custom metric that adds
`clicks@google-ads` to `clicks@mntn` is refused at save, because `clicks@mntn` isn't a key; if
MNTN is later listed and a period has no MNTN clicks, that part has no value and the custom
metric follows its existing rules for a part with no value. It never reads the null as 0, and a
test says so (Decision 5).

### 3. The connector SDK: no change

The SDK doesn't declare ad measures. A stream lists its own `measures` by name
(`StreamDefinition.measures` in `packages/connectors-sdk/src/types.ts`) and validates its rows with
its own Zod schema; the column mapping into `wh` lives in `packages/warehouse/src/mappings`. A
click-less connector simply leaves `clicks` out of its stream's measures and its row schema, and
its `wh` mapping writes `clicks: null`. The only `clicks` in the SDK is the test fake's row schema
(`packages/connectors-sdk/src/testing/fake.ts`), which models a platform that reports clicks and
stays as it is.

The shared contracts this ADR changes are the **warehouse schema** (Decision 1) and the **metric
catalog** (`pairedOn` on the three click rates, Decision 2). Both change here, through this
accepted ADR, and nowhere else.

### 4. The migration

The next free migration number, `<NNNN>_ad_clicks_nullable`:

- **Up:** `alter table … alter column clicks drop not null` on the six tables. Postgres 16
  applies it to every monthly partition of a partitioned parent. No data changes.
- **Down: refuses when nulls exist.** For each table, if any row has `clicks is null`, the down
  raises an exception naming the table and the count, and changes nothing. With no nulls, it sets
  `not null` again. It doesn't fill 0 (that is the very lie this ADR removes) and doesn't delete
  rows (migration `0101`'s down deletes HubSpot's rows, but here the rows carry spend and
  impressions a team reports on, and dropping them silently is worse than stopping). An operator
  who really wants to go back deletes the click-less connections first, which purges their rows
  (`packages/db/src/connection-purge.ts`), then runs the down.

### 5. Tests required

- **Migration up and down** (`packages/db/test`): up on a database with rows keeps every value;
  a row with null clicks inserts after up, in a partition and in each re-cut table; down with no
  nulls restores `not null`; down with one null row raises and leaves the schema as it was.
- **Semantic null handling** (`packages/semantic/test`): `clicks@<provider>` over a period whose
  rows all have null clicks returns null, not 0; a period with some reported and some null days
  sums only the reported ones; `ctr` and `cost_per_click` over a provider with one connection
  reporting clicks and one not divide only the reporting connection's impressions and spend;
  `ad_conversion_rate` likewise; a provider not in `REPORTED_BY.clicks` is refused for `clicks`,
  `ctr`, `cost_per_click` and `ad_conversion_rate`, and not offered by `bareKeyReads`; the
  re-cuts (ad group, ad, device) follow the totals; a custom metric reading `clicks@<provider>`
  over a period with only null clicks never gets 0 for that part.
- **Tenant isolation, unchanged:** the existing isolation tests for the ad tables keep passing,
  and one new case shows a workspace's null-click rows never appear in another workspace's
  answer. No query path is new, so no new isolation suite is needed.
- **Existing providers:** every existing connector's contract tests pass unchanged, proving no
  provider's clicks turned null.

### 6. MNTN's own metrics

MNTN's Reporting API 3.0 is public:

- Host `https://api3.mountain.com`; an OpenAPI 3 spec (version 3.9.1) at
  [api3.mountain.com/docs](https://api3.mountain.com/docs), with the machine-readable spec at
  `/api-docs/API` and `/api-docs/Batch`.
- Auth: one advertiser API key per account, sent as the `key` query parameter, found under My
  Account > API ([Access your reporting API key](https://help.mountain.com/en/articles/6511970-access-your-reporting-api-key)).
- Endpoints: `GET /apilist` (the tables and columns this advertiser can read), `/apidata`
  by `GET` or `POST` (a query: `data` columns, `begin`, `end`, `filter`, `format=json`, `limit`,
  `offset`), and an async `POST /batch` plus `GET /batch/{batchId}` for large pulls.
- Columns are `Table.Column`, with metrics on the `Graph` table and dimensions on `CampaignInfo`,
  `CreativeInfo` and `AdInfo`; `Graph.Day` gives daily rows.
- History: the dimensional dataset starts January 1, 2023; older data was only in API 1.0, which
  stopped returning data on April 1, 2026
  ([Upgrade to API 3.0](https://help.mountain.com/en/articles/9106215-upgrade-to-api-3-0);
  [Airbyte's MNTN source](https://docs.airbyte.com/integrations/sources/mntn)).
- Attribution: verified visits and conversions are First Touch by default; Last Touch columns
  are separate (`Graph.LastTouchConversions`, ...). Data lands daily, about 36 hours behind.
- No published rate limits.

What MNTN binds to existing catalog inputs (its connector ADR settles the details):

| Catalog input                           | MNTN column                                           |
| --------------------------------------- | ----------------------------------------------------- |
| `spend`                                 | `Graph.Spend`                                         |
| `impressions`                           | `Graph.Impressions`                                   |
| `ad_conversions`, `ad_conversion_value` | `Graph.Conversions`, `Graph.OrderValue` (First Touch) |
| `view_through_conversions`              | `Graph.ViewConversions`                               |
| `video_p25` to `video_completions`      | `Graph.Vast25Completion` to `Graph.Vast100Completion` |
| `reach` (a stored period, ADR 0035)     | `Graph.HouseholdsReached`, at its own period          |

What it may need that the catalog lacks: **verified site visits** (`Graph.Visits`) and cost per
visit, and possibly TV commercials aired (`Graph.TVCommercialsAired`). Each is a new `wh` column
and catalog input, so the MNTN connector's own ADR proposes them; this ADR doesn't.

**The spec does list clicks.** `/apilist` is per advertiser, and the shared column enumeration in
the spec includes `Graph.Clicks`, `Graph.CostPerClick`, `Graph.ClickConversions` and
`Conversions.ClickThrough`, alongside `Graph.DisplayImpressions` and `Graph.SocialImpressions`:
MNTN also sells display and social, which can be clicked. Whether a CTV-only account's `/apilist`
offers `Graph.Clicks`, and what it returns for TV impressions, can't be checked without an account.
This doesn't change the decision (a click-less platform needs null either way), but it changes how
MNTN uses it: see the open questions.

## Consequences

- A click-less platform connects without lying: its spend, impressions and conversions report
  normally, and every click metric is plainly unavailable rather than zero.
- The next CTV, audio or out-of-home connector needs no schema work for clicks.
- Every reader of `clicks` must handle null. The semantic layer does it in one place (the
  binding's `rows`), and the Drizzle type makes the compiler find the rest.
- The click rates pair on clicks, so a provider with partial click coverage gets a correct rate
  over the rows that have clicks, at the cost of a slightly costlier query (one more row filter).
- The down migration can block a rollback once a click-less connector has synced. That is
  deliberate.

## Amended at build

Built as decided, as migration `0104_ad_clicks_nullable`, with three details the decision didn't
settle:

- **A conversion action's rows pair on their campaign day's clicks.** Meta's, TikTok's and the
  other platforms' purchases live on the action tables, which have no clicks column, so pairing
  `ad_conversions` on clicks row by row would have dropped them. Each action row (and each of its
  re-cuts) counts only when its campaign has a row for that day with clicks reported, read from
  `wh.ad_campaign_daily`. That is the same row set, since a re-cut's clicks are null exactly when
  its campaign total's are (Decision 1).
- **An effort adds the click rates across platforms.** An effort's CTR or cost per click on two
  platforms is the ratio of the platforms' summed parts, as before. Every platform in
  `REPORTED_BY.clicks` reports clicks on all its rows, so each platform's paired parts are its plain
  ones. A rate paired on anything else (ad conversion rate included) is still refused across
  platforms, as it was.
- **The refusal tests use YouTube, not MNTN.** MNTN has no mapping until its connector lands, so the
  tests show that a provider with no clicks (YouTube's channel data) is refused for clicks, CTR, cost
  per click and ad conversion rate, and never offered. The MNTN connector adds its own case.
- **The MNTN connector (#353) settled the open questions this way, pending a recording from a real
  account** (its fixtures are hand-built from the spec, so the connector is Beta):
  1. Each sync reads `/apilist` and asks for `Graph.Clicks` only when it's offered: offered, MNTN's
     number is written, 0 included; not offered, clicks are null. `mntn` stays out of
     `REPORTED_BY.clicks`, so `clicks@mntn`, `ctr@mntn`, `cost_per_click@mntn` and
     `ad_conversion_rate@mntn` are refused even for an advertiser offered clicks. Still open:
     whether a CTV-only advertiser is offered clicks, and what they count.
  2. `video_p25` to `video_completions` bind to `Graph.Vast25Completion` to
     `Graph.Vast100Completion`, stored as counts like every platform's but Google's.
     `Graph.CompletedViews` isn't read. Still open: whether the two differ.
  3. `spend` binds to `Graph.Spend`. Still open: checking it against an invoice.
  4. `ad_conversions` and `ad_conversion_value` bind to `Graph.Conversions` and `Graph.OrderValue`
     (First Touch), on the campaign rows as Google's are, and `view_through_conversions` to
     `Graph.ViewConversions`. The Last Touch conversions, order value, view conversions and visits,
     and `Graph.Visits`, land in `raw` only. Offering them through the Fields page (ADR 0044) is
     left to a follow-up. Reach isn't read.

## Open questions

1. **Does MNTN report clicks for CTV?** Its spec lists `Graph.Clicks`, but the docs don't say
   whether a CTV-only advertiser gets it or what it means for a TV impression. Recommended: the
   MNTN connector reads `/apilist` per connection and requests `Graph.Clicks` only when offered.
   Offered: write MNTN's number, 0 included, since MNTN reported it. Not offered: write null.
   Keep `mntn` out of `REPORTED_BY.clicks` until a recorded response from a real account shows
   clicks; add it then. Settle it with a recording in the connector PR.
2. **Completed views or VAST 100%?** MNTN has both `Graph.CompletedViews` and
   `Graph.Vast100Completion`. Recommended: bind `video_completions` to `Graph.Vast100Completion`,
   so it lines up with `Graph.Vast25Completion` to `Vast75Completion` as one watch-depth series,
   and record the mapping in the connector ADR once a recording shows whether the two differ.
3. **Spend column?** MNTN reports `Graph.Spend`, `Graph.TVSpend` and `Graph.MediaSpend` among
   others. Recommended: `Graph.Spend`, the total the advertiser is billed, as Choozle binds its
   advertiser cost; confirm against an invoice-matched recording.
4. **First or Last Touch conversions?** Recommended: First Touch, MNTN's own default, for
   `ad_conversions`; land Last Touch in `raw` and offer it through the Fields page (ADR 0044)
   rather than a second catalog input.
