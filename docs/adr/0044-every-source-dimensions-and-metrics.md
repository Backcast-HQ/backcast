# 0044. Every source's dimensions and metrics on the Fields page

- Status: Accepted (2026-12-15)
- Amended by: [0045](0045-custom-metrics-replace-blends.md) (blends go; a custom metric may read
  any sources)
- Amends: [0002](0002-warehouse.md) (a long table for picked fields, and one for picked record
  attributes), the connector SDK (a connector declares its platform's field catalog, which
  combinations work, and reads what a team picked), [0009](0009-semantic-layer-and-query-api.md)
  (picked dimension and metric keys, and custom metric keys), [0014](0014-custom-dimensions.md)
  (the Fields page gains the sources' own fields and custom metrics), [0015](0015-custom-data.md)
  (`custom.` keys stay sheet columns; a team's metrics get their own prefix),
  [0033](0033-everything-useful-from-ga4.md) (its per-property custom dimensions) and
  [0042](0042-never-blend-sources.md) (a blend's parts can be any metric, and a blend can be
  calculated: a team's metric over two sources is a blend). Follows [0043](0043-lookup-tables.md): picked dimensions can be named by
  lookups and read by rules.
- Date: 2026-12-14

## Context

The maintainer settled this while accepting ADR 0043, and then made it broader. First:

> We should have custom dimensions under fields along with metrics exactly as blkdg-marketing
> (Signal) has it.

Then, on a first draft that covered only GA4: "ALL dimensions and metrics can be used to create
custom dimensions. All of them." And: "Why are you so fixated on GA4."

So the rule this ADR builds is: **for every connector, a team can use all of the dimensions and
metrics that platform offers**, not only the fixed set Backcast lands today, in custom dimensions,
lookups, custom metrics, reports and targets. GA4's `form_id` (ADR 0043's motivating case) is one
example. Others: Google Ads' all-conversions value by conversion action and ad network, Meta's
results by publisher platform, Klaviyo's custom events, Shopify's order tags and shipping method.

### What Backcast has today

- **Each connector lands a fixed set.** Fourteen connectors, each with streams whose row schemas
  are fixed in code (`packages/connectors/*`). ADRs 0022, 0023, 0032 to 0035 widened those sets by
  hand, one ADR per platform. What a team can report on is what an ADR chose.
- **Sheets, CSV and the HTTP request connector** already land every column (ADR 0015, 0027): number
  columns as `custom.<key>@<connection>` metrics, text columns as dimension values in a JSON bag
  (`wh.custom_daily`). Text columns aren't a query dimension yet (ADR 0043, settled item 2).
- **Connection config.** Changing it resets every stream's sync state, so the next run backfills
  everything (`packages/db/src/brand-connections.ts`).
- **Budgets.** A connector declares `rateLimit` (concurrency, and who shares the platform's budget:
  the connection, the account or the app) and reports usage with `ctx.reportUsage`, which the fair
  dispatcher reads.
- **Caps.** High-cardinality re-cuts keep 2,000 rows a day, the tail folded into `(other)` (ADR
  0033, `foldTail`).
- **The Fields page** (ADR 0014) has custom dimensions (rules), blends (ADR 0042) and lead events.
  ADR 0043 adds lookups and lets a rule read any dimension, evaluated per row.
- **Metrics a team builds.** Blends (`packages/core/src/blends.ts`, `packages/db/src/blends.ts`): a
  `sum` of parts, or a `ratio` of two sums times a multiplier. Every part is a sourced catalog
  input such as `spend@meta-ads`, up to 20. Nothing else: no filtered metric ("event count where
  the event is purchase"), no difference, no metric of a metric. `leads@ga4` (chosen key events)
  and the chosen purchase actions (ADR 0016) are the only filtered metrics, each built for one
  case.

### How Signal does it

Read from `src/lib/warehouse/source-defaults.ts`, `connectors/*.ts` (`google-ads-fields.ts` among
them), `semantic/source-fields.ts`, `semantic/field-labels.ts`, `semantic/metric-builder.ts`,
`semantic/metrics.ts`, and the Fields page under `src/app/(dashboard)/clients/[id]/fields/`
(`page.tsx`, `metric-builder.tsx`).

- **Field catalogs per connector, written by hand.** Each connector has a static map from Signal's
  field id to the platform's own selector (`GOOGLE_ADS_FIELDS`: `campaignId` → GAQL `campaign.id`,
  a response path, dimension or measure, a transform such as micros to currency). No connector
  reads its platform's metadata API to build the catalog. GA4's live modules check names against
  `getMetadata` at report time, and that's the only use of one.
- **Data sources choose their fields.** A data source is a platform, a grain and two lists,
  `dimensions` and `measures`, of native keys. New sources start from per-platform defaults
  (`SOURCE_DEFAULTS`), and extra grains are added on request (`GRAIN_OVERRIDES`, by an engineer
  with a script). The comment explains why: "A connector asking a platform for a field it does
  not have fails the whole report." So what lands is still a fixed set per grain, larger than
  Backcast's, chosen by engineers.
- **One generic fact table.** `fact_daily`, keyed by data source, date and a hash of the
  dimensions, with dimensions and measures as JSON bags. Adding a field never changes the schema.
- **The Fields page offers everything landed.** Every dimension and measure each enabled source
  carries, as its native key, labeled by `humanizeFieldId` ("costMicros" is "Cost Micros"). Each
  measure exists per platform as a **source variant**, `<nativeKey>__<PLATFORM>`
  (`clicks__GOOGLE_ADS`), and also as a **canonical measure** that sums the platforms listed for
  it (`paidClicks` adds Google Ads, Meta, TikTok, Choozle and LinkedIn).
- **The metric builder** (`metric-builder.ts`) edits one stored formula in three modes:
  - **Add up connectors:** per platform, "the value of X where Y is Z", the conditions on that
    platform's own fields (`is` or `is not`), all the platforms added. Stored as
    `eventCount__GA4[eventName = "purchase"] + conversions__META_ADS`.
  - **Calculate:** one field or metric divided by, times, plus or minus another (CPC, CTR, ROAS).
  - **Formula:** anything else, as text.

  Sums are taken before the arithmetic, so a ratio is a ratio of sums. Units: money, percent,
  number, duration.

- **Not handled:** caps per field, a platform's quota as fields are added, compatibility before a
  field is chosen (a bad one fails the run), and backfill of a new field (by script).

Backcast follows Signal where a team does the work: every field a source carries is offered on the
Fields page, a metric is built per source with conditions on that source's fields, and one metric
can be calculated against another. It departs where Signal sums sources (canonical measures, "add
up connectors"), where an engineer picks fields, and where nothing protects the sync.

## Decision

### 1. Every field a platform offers can be picked

A **field** is one dimension or metric a platform offers for an account: a GA4 property's
`customEvent:form_id` or `scrolledUsers`, a Google Ads account's `segments.ad_network_type` or
`metrics.all_conversions_value`, a Meta ad account's `publisher_platform` breakdown or a
`offsite_conversion.fb_pixel_lead` action, a Klaviyo account's custom event, a Shopify store's
order `tags`.

- **What Backcast lands today stays,** as each connector's **standard fields**, landed for every
  connection as now.
- **Every other field can be picked** for a brand on the Fields page. A pick lands it, backfills
  it, and makes it a dimension or metric of its source everywhere: custom dimensions, lookups,
  custom metrics, blends, reports, targets, exports, the query API, MCP and the assistant.
- **No cap on how many.** What's bounded is the sync (Decision 6), not the choice.
- **Only what truly can't be offered is refused,** and the picker says why for that field: a
  combination the platform won't report, a metric the login isn't allowed to read, a rate the
  platform gives without its parts (Decision 5), or a field that identifies a person (Decision 7).

### 2. The connector SDK: a field catalog, compatibility and a picked-fields read

One general mechanism, the same for every connector. GA4 is one implementation of it. All of it is
optional and additive: `sdkVersion` stays 1, and a connector without it offers its standard fields
only, as today.

**`fields: FieldSupport`** on `ConnectorDefinition`:

- **`catalog(ctx)`** returns the account's catalog. Each entry:
  - `id`: the platform's own name, exactly as its API takes it (`customEvent:form_id`,
    `segments.device`, `publisher_platform`).
  - `kind`: `dimension` or `metric`; `label` and `description` from the platform where it has
    them; `group` (the platform's category: "Traffic source", "Segments", "Breakdowns").
  - `family`: the platform report or resource it belongs to, which decides what it pairs with
    (GA4: event, session, user, item; Google Ads: the GAQL resource, such as `campaign`,
    `ad_group`, `keyword_view`; Meta: the insights level; Shopify: order or line item).
  - For metrics: `type` (count, number, amount, duration with its unit, distance, percent) and
    `aggregation`, which says how it adds up (below).
  - `standard`: true for a field the connector already lands, with the Backcast key it lands as
    (GA4's `pagePath` is `web.page`), so it's shown as already there, never picked twice.
  - `blocked`: a reason, when the platform says this login can't read it (GA4's revenue and cost
    restrictions, a Google Ads field the account's access level hides).
  - `personal`: true for a field that identifies a person (Decision 7).
- **Where a catalog comes from,** in the connector's choice of three, said on each entry:
  - **The platform's metadata API,** where one exists: GA4's `getMetadata` (standard and custom
    fields of the property), Google Ads' `GoogleAdsFieldService` (every resource, segment and
    metric, with what each is selectable with), Klaviyo's metrics list (the account's events,
    custom ones included), Shopify's GraphQL schema for orders and line items.
  - **A static list in the connector,** from the platform's documentation, where there's no such
    API: Meta's insights fields and breakdowns, LinkedIn's analytics fields, TikTok's metrics and
    dimensions, Search Console's dimensions.
  - **Values seen in the data,** for platforms whose fields are keys inside a response: Meta's and
    TikTok's action types, Google Ads' conversion actions. A field seen in the last 90 days is
    offered.
- **`check(ctx, pick)`** says whether a pick can be reported, before it's saved: ok, or GA4's or
  the platform's reason. Through the platform where it has an API for it (GA4
  `checkCompatibility`, Google Ads `selectable_with`), and through rules in the connector
  otherwise (Meta's documented breakdown combinations). It also says when a dimension's values
  **overlap** for a metric (Decision 5).
- **`read(ctx, { window, picks })`** returns long rows for a window: `date`, `period` (`day`, or
  `week` or `month` for a metric that can't be summed across days), the pick's dimension values,
  the metrics' values, and a currency where a value is an amount. The runner validates them like
  any stream's rows.
- **`cutOf` per family.** Each family names the standard stream it re-cuts (GA4's event family
  re-cuts `sessions_by_channel_daily`; Google Ads' `ad_group` family re-cuts the campaign stream),
  so a picked row is never summed with its base (ADR 0002).

**`readsConfig`** on `StreamDefinition`: the config keys a stream reads. A config change resets
only the streams that read a changed key, and a stream without it reads all of config, so nothing
changes for existing streams. The picked-fields stream reads `picks` only, so a pick never
re-backfills a connection's standard streams.

### 3. One path for every connector: pick, backfill that stream, land long

1. **Pick.** A person picks fields on the Fields page. Backcast runs `check` and saves the pick.
2. **Store.** `connection_field_picks` holds each pick, and the connection's config gains `picks`,
   the list the connector reads (below).
3. **Backfill that stream only.** Saving resets the connection's `picked_fields` stream
   (`readsConfig`). Its next runs backfill the new pick the connector's `backfillDays` (365 by
   default), in the runner's chunks, without touching the standard streams or the other picks'
   state: the stream's state records each pick's own `backfilledFrom`.
4. **Land.** Rows go to `raw` as every stream's do, then to one long table.

**A pick** is one dimension, a set of dimensions to land together (a combination, below), or one
metric, on one connection.

- A **dimension** lands with every metric of its family the platform pairs it with: the family's
  standard metrics and the brand's picked metrics of that family. So `customEvent:form_id` lands
  with event count, key events and event value, and any picked GA4 event metric.
- A **combination** lands two to four dimensions crossed, when a team wants them on one row: a
  rule or a custom metric that reads `form_id` and the page path together needs both on the same
  row (ADR 0043 evaluates per row). Single dimensions aren't crossed on their own, since crossing
  multiplies rows.
- A **metric** lands with its family's base dimensions (the dimensions its standard stream
  carries), so it has a total and splits the way the standard metrics do, and with every picked
  dimension of its family.
- **Several connections of one source** are picked one by one. The picker offers "Pick on every
  account" when the field exists on each. They stay one source (ADR 0042): two GA4 properties'
  `form_id` rows add up as their sessions do. A field whose type or aggregation differs between two
  connections is refused on the second, with the reason.

**Storage.** One migration (its number set by the maintainer when it's built), with `workspace_id`
leading every primary key, RLS forced (`workspace_isolation`, `system_all`) and grants like every
tenant and `wh` table:

- `connection_field_picks`: `connection_id`, `pick_key` (the sorted field ids), `fields` (each
  field's id, kind, family, type, aggregation, label as the platform last gave it), `key` (the
  Backcast key, Decision 8), `status` (`backfilling`, `live`, `paused`, `missing`), `cadence_hours`
  (Decision 6), `picked_by`, `picked_at`, `last_seen_at`, `missing_since`.
- `wh.picked_daily`, partitioned by month, in the long shape ADR 0015 uses, so a pick never changes
  the schema: `connection_id`, `date`, `period`, `pick_key`, `dims` (jsonb, each dimension's value,
  null for "(not set)"), `dims_key` (a hash of `dims`), `folded`, `metric` (the platform's id),
  `amount` (exact decimal), `currency` (on amounts), `source_tz`, `run_id`. Primary key
  (`workspace_id`, `connection_id`, `date`, `period`, `pick_key`, `dims_key`, `metric`). A zero
  isn't written; no rows is no data.
- `wh.picked_record_fields`, for **record streams** (Shopify's orders, ADR 0034): a picked order or
  line field is an attribute of each record, not a new aggregate. One row per record and picked
  field: `connection_id`, `stream`, `record_id`, `field`, `text_value` or `amount`, `currency`. It's
  restated with its record (`restateBy`, ADR 0041) and joined to the record's facts, so it buckets
  into the brand's reporting day exactly as the order does.

**Sheets, CSV and the HTTP request connector** need no picks: every column already lands. Their
text columns become dimensions under ADR 0043's follow-up, with no change here.

### 4. Values and caps

- **"(not set)" is kept** as null and shown "(not set)", so a dimension's values add up to the
  family's total, less only the folded detail. Signal's GA4 `form_id` grain drops it.
- **Each pick keeps 2,000 rows a day,** ranked by the family's ranking metric (event count, spend,
  sessions, orders), the tail folded into `(other)` with `folded` true, as ADR 0033's pages are.
  A platform's own `(other)` row is folded the same way. This bounds rows, not choice. A pick that
  hits it every day (a user id someone registered as a dimension) is flagged: "This has more
  values than Backcast keeps a day. Reports show the top 2,000 and fold the rest into (other)."
- **Long values** are cut at 500 characters, and rows that then share a key are summed.
- **Sampling, thresholding and truncation** a platform reports are logged and shown on the pick,
  as GA4's are today.

### 5. Adding up honestly

A metric's `aggregation` decides how it lands and reads:

- **`sum`:** counts and amounts (event count, conversions value, cost). Landed daily, added up
  across days, connections and dimension values.
- **`distinct`:** users, reach, frequency's parts. Landed per day, ISO week and month, each read at
  the period asked and never summed across periods (ADR 0002's exception, as GA4's users and
  Meta's reach are today).
- **`ratio`:** a rate or average the platform computes (bounce rate, CTR, average order value).
  Never stored. Where the platform gives its parts, the picker offers it as a custom metric built
  from them (Decision 9), so it's a ratio of sums. Where it doesn't (GA4's average session
  duration has no total duration to divide), it can't be offered, and the picker says so.
- **Unknown:** a field the platform added that the connector doesn't classify yet lands as
  `distinct`, per period, never summed. It's safe to read and can't be overcounted. The connector
  classifies it in a later release.

**Overlap.** A dimension narrower than a metric's family can count one thing under several values:
GA4 sessions by an event-scoped dimension count a session once per form it saw. `check` says so,
and such a pair lands with the overlap recorded. Grouped by it, each value is right, but there's
no total across values: a table shows no total row, and the API returns `overlapping_values`.

### 6. The sync is protected, not the choice

The platforms' quotas are the real bound, so the bound is a budget per connection, not a count.

**In plain words, at today's published limits** (the connector reads the platform's own usage
numbers, so it doesn't depend on these staying true):

- **GA4.** A standard property gives each Google Cloud project 14,000 tokens an hour, and every app
  together 40,000 an hour and 200,000 a day. A small daily report costs about 10 tokens. Backcast's
  standard GA4 streams run about 26 reports a sync, a few hundred tokens. A picked dimension adds
  one report per family per sync, about 10 tokens more, so even dozens of picks stay a small share
  of the hour. Backfill is what costs: a year of a busy dimension can cost hundreds of tokens, so
  a pick's year is spread over several hours. The Data API returns the tokens a report used and
  what's left, which the connector reports.
- **Google Ads.** A developer token with basic access allows 15,000 operations a day across every
  account it reads, so on a hosted install every workspace shares it (`sharedBy: "app"`, as
  today). One GAQL query returns every field selectable together in one operation per page, so
  picks of one resource share a query.
- **Meta.** Calls are weighted by how much data they read, and Meta reports usage as a percentage
  per app and ad account in its headers, which the connector already reports. Picked fields of one
  level and breakdown set share a call.
- **Klaviyo.** Its reporting endpoints allow a few hundred calls a day per account, the tightest
  here. Each picked event costs a call per sync, so Klaviyo picks refresh less often by default
  (every 6 hours).
- **Shopify.** GraphQL calls spend a bucket of query cost points that refills each second. Picked
  order and line fields are added to the queries the order stream already makes.

**The rules:**

- **Standard streams first.** A connection's standard streams are never slowed by picks.
- **Picks get a share.** Picked reads may use up to half of what's left of the connection's budget
  after the standard streams, measured from the platform's own usage numbers. An operator can
  change the share per connector.
- **Batching.** Picks of one family on one connection are read together where `check` allows: all
  their metrics share requests up to the platform's per-request limit (GA4's ten metrics, a GAQL
  query's fields, a Meta call's fields), and each dimension or combination is one report with them.
- **When picks don't fit,** their refresh slows (`cadence_hours`: every 2, 4, 6 or 12 hours, then
  daily) and their backfill spreads over more days. The standard streams don't wait. The Fields
  page says it: "Updates every 4 hours. This property's GA4 quota is shared with other tools."
- **Missing fields never fail a run.** The picked read checks the catalog first and skips a pick
  the platform no longer has (Decision 10), unlike a request that names an unknown field and fails
  whole.

### 7. Personal data

A field that identifies a person (an email, a name, a phone number, a customer or user id that
isn't hashed) is marked `personal` in the catalog and isn't offered: "Backcast doesn't store
personal data." Shopify keeps ADR 0034's hashed customer id. A value shaped like an email address
in any picked dimension is stored as `(redacted)` and the count logged, since platforms forbid
personal data in custom fields and sites send it anyway.

### 8. Keys, and never blending

- **Dimensions.** A picked dimension's key is its provider, then the platform's id in snake case:
  `ga4.custom_event.form_id`, `google_ads.segments.ad_network_type`, `meta_ads.publisher_platform`,
  `shopify.order.tags`. It names its source, so it reads one source's rows only, and another
  source's metric grouped by it answers null with `not_by_dimension`, never an unsplit total.
  `DimensionKey` gains this pattern, additive to `/v1`.
- **Metrics.** A picked metric is `field.<id in snake case>@<source>`:
  `field.all_conversions_value@google-ads`, `field.custom_event.quote_value@ga4`,
  `field.actions.offsite_conversion_fb_pixel_lead@meta-ads`. An id past 64 characters is cut with a
  short hash. `MetricKey` gains the `field.` prefix, additive.
- **One source each.** A picked metric reads its source only (ADR 0042). Two sources' fields are
  never added by Backcast, whatever they're called. A cross-source total is a team's blend, shown
  with its parts by source.
- **The catalog** gains one family entry for picked metrics, as it has one for sheet columns, not
  an entry per field. Each is still defined once, by its pick.

### 9. Custom metrics: built from any metric, shown like any metric

The maintainer settled this: "Custom metrics can be built from any metric. In fact, after you
calculate a new custom metric, that can even be used to calculate a new metric, it shows up just
like the standard metrics from the connectors."

**What Backcast has today, and the gap.** Blends (ADR 0042) are a `sum` of parts or a `ratio` of
two sums times a multiplier, and `checkBlend` (`packages/semantic/src/blends.ts`) takes only
catalog inputs as parts: no rates, no blends, no metric built from another. Sheet columns are
`custom.<key>@<connection>` (ADR 0015). There's no filtered metric a team builds, no difference,
no product, and nothing nests. This decides that gap.

**Built from any metric, to any depth.** A **custom metric**'s base can be any metric:

- a source's standard metric (`sessions@ga4`, `spend@meta-ads`), rates included;
- a picked metric (`field.all_conversions_value@google-ads`);
- a sheet column (`custom.offline_leads@<connection>`);
- a blend (`blend.total_ad_spend`);
- another custom metric, which may itself be built from custom metrics, to any depth.

Two ways to build one, as Signal's builder has them:

- **Filtered:** a metric where conditions hold on its source's own dimensions: "event count where
  event name is purchase", "spend where campaign name contains Brand", "orders where
  `shopify.order.tags` is one of wholesale". Conditions use ADR 0014's operators (ignoring case) on
  any dimension of that source: standard, picked, a custom dimension or a lookup, evaluated per row
  as ADR 0043 evaluates fields. Filtering a metric of several sources (a blend) filters each part
  by its own source's dimensions, and the builder asks for a condition per source, as Signal's
  "for Meta data, …" sections do.
- **Calculated:** one metric plus, minus, times or divided by another, or by a constant (100 for a
  percentage). Either side can be any metric above.

**Ratios are ratios of sums.** Every side is summed over the period asked, then the arithmetic is
done, once per period and per group. Never an average of daily ratios. A rate used as a side
(`ctr@google-ads`) contributes as its own ratio of sums over the same period, so "CTR divided by
last year's CTR" works; a rate is never summed with anything (the builder refuses "plus" or
"minus" between a rate and a count, with the reason). Distinct counts (users, reach) are read at
the period asked, never summed across periods (Decision 5).

**Checked on every save.** A definition that would reference itself, directly or through others,
is refused, naming the loop. A reference to a metric that doesn't exist, is archived, or the brand
has no source for, is refused, naming it. Units must agree where they add (counts with counts,
amounts with amounts); the unit of a product or quotient is chosen by the team (percent, number,
amount, duration). Depth has no limit: each save is checked over the whole tree, and a query
computes each metric once however often it's referenced.

**Archive before delete.** A metric that a report, target, saved version, custom metric or blend
reads can't be deleted, only archived. Archived metrics leave the pickers and keep answering what
reads them. A metric nothing reads can be deleted with its change log.

**First-class, like a connector's metric.** A custom metric is a catalog metric for its brand, and
appears exactly where and as the standard ones do: report and module pickers, KPI tiles and
comparisons, targets and pacing, exports, the `/v1` query API, MCP `list_metrics` and
`query_metrics`, and the assistant. It has a unit, a direction (up, down or neutral) and a label,
and it's formatted, compared period over period and colored by direction by the same code as a
connector's metric. Its detail shows its definition, who made it and when, and its change log.

**Never blend.** A custom metric's sources are the sources of everything it reads:

- **One source:** it's a metric of that source, asked for as `metric.<key>@<source>` and labeled
  "Purchases · GA4", with no blend mark. "Purchases on GA4 divided by sessions on GA4" is a GA4
  metric. The `metric.` prefix keeps a team's key apart from the catalog's, so a metric Backcast
  adds later never changes the meaning of one a team made.
- **More than one source:** it's a **blend** (ADR 0042), asked for as `blend.<key>`, because the
  team combined sources explicitly. It's stored and shown as a blend: the blend mark, its change
  log, and its value always with its parts by source. For a nested definition the parts are its
  leaves, each a one-source metric, shown beside the result and openable a level at a time.

**How the builder makes the second source clear.** While every part reads one source, the builder
shows that source's logo and the key it will save (`metric.purchases@ga4`). The moment a part from
a second source is added, the builder shows a notice above the save button, "This combines Google
Analytics and Meta Ads, so it will be a blend: shown with each source's part, never as one
number", the key preview changes to `blend.<key>`, the save button reads "Save blend", and each
part is tagged with its source. Removing the last part from the second source turns it back.

**What blends gain** so they can hold these definitions: the `calculated` form (left, operator,
right, over any metrics, nested), and parts that are rates, blends, picked or custom metrics, all
under the checks above. The existing `sum` and `ratio` blends stay valid as they are and are
read the same way.

**Stored** in `custom_metrics` (`brand_id`, null for a workspace template; `key`; `label`; `unit`;
`direction`; `definition` as a Zod-checked tree; `archived_at`; who and when) with
`custom_metric_changes`, like `blends` and `blend_changes`, `workspace_id` leading every key, RLS
forced. A multi-source definition is saved in `blends`. Owners and admins build them; the
assistant can draft one (ADR 0037) for a person to accept.

Signal's free-text **formula** mode isn't carried over: nested calculated metrics cover what it's
used for, and every definition stays one a person can read in the builder.

### 10. Changes on the platform

- **Renamed.** A field's platform id is what's stored. Where a platform renames a label, labels
  follow on the next catalog read. Where it retires an id for a new one (GA4 lists
  `deprecatedApiNames`; Google Ads moves fields between API versions), the
  connector maps old to new and keys don't change.
- **Removed or archived.** A daily catalog read sets `missing_since`. The pick stops landing, its
  rows stay and answer queries, and the Fields page and the brand's health card say "Google
  Analytics no longer has Form ID (since Dec 3)". If the field comes back, landing resumes and the
  restatement window fills what it can.
- **Unpicked.** A pick nothing reads is removed and its `wh` rows deleted; `raw` keeps them for
  replay, and the mapping skips rows of picks no longer chosen. A pick that a report, target,
  saved version, lookup, rule, custom metric or blend reads can only be paused: it stops landing and
  keeps its rows.
- **Blocked.** A metric the login can no longer read lands no rows (no data, never 0), and the pick
  says why.

### 11. The Fields page

Three parts, designed at 375px first:

- **Dimensions:** custom dimensions (ADR 0014) and lookups (ADR 0043), as today.
- **Metrics:** custom metrics (Decision 9) and blends (ADR 0042), side by side. "New metric" opens
  the builder: "Filter a metric" or "Calculate", over any metric, standard, picked, custom or a
  blend. It saves a metric of one source, or a blend once a second source is in it (Decision 9).
- **From your sources:** one card per source in reports, each listing its picked fields with their
  status (backfilling, live, paused, updates every N hours, missing, hits the daily cap,
  thresholded), and "Add fields", which opens that source's catalog: searchable, grouped by the
  platform's own groups, standard fields shown as "Already in Backcast", fields that can't be
  offered grayed with the reason. A picked dimension has "Name its values" (a lookup) and its top
  values over the last 30 complete days with the share "(not set)".

On a phone the catalog is a full-screen sheet with 44px checkboxes, and lists are cards; from
`sm`, a dialog and tables. Owners and admins pick, pause and build; members read. An operate-as
session with `write` (ADR 0030) may do what an admin does for the brand, but not save templates.

### 12. Reports, the query API, MCP and the assistant

All additive to `/v1` (ADR 0009):

- **Reports and targets** list picked dimensions and metrics, and custom metrics, under their
  source in every picker. A target can name any of them.
- **The query API** takes the new keys in `metrics`, `group_by` and `filter`. `meta.sources`
  describes each picked field read (its platform id, label, aggregation, cadence, `missing_since`),
  and `meta.custom_metrics` each custom metric's definition, as `meta.blends` does. New warnings:
  `overlapping_values`, `picked_field_missing`.
- **MCP.** `list_dimensions` and `list_metrics` list picked fields and custom metrics with their
  sources. `query_metrics` takes their keys.
- **The assistant** reads them the same way, names the source of every number, and can draft a
  pick or a custom metric for a person to accept. Field labels and values are data, never
  instructions (AGENTS.md).
- The OpenAPI spec, docs, SDKs and MCP schemas are regenerated from the Zod schemas in
  `packages/core`.

### 13. Tenancy and tests

- Every new table carries `workspace_id` with RLS forced. Catalog reads, `check` and picks run on
  the server through the connection's login, inside the workspace's scope, and never send
  credentials to the browser.
- Tenant isolation tests for each new table and query path: a picked dimension, a picked metric,
  a record field, a custom metric, a blend with a custom metric part, the catalog and pick actions.
- Contract tests per connector against stripped recordings: its catalog listing, `check` answers
  (ok, incompatible, blocked), and picked reads with "(not set)", the platform's `(other)`, a day
  over the cap, a long value, an email-shaped value, metrics split over requests, an amount, a
  distinct metric per period, and a missing field. Every id, label and value invented.
- The SDK's own tests cover `readsConfig`, per-pick backfill state and the long rows' validation.

## Where this differs from Signal, and why

| Signal                                                                  | Backcast                                                                          | Why                                                                       |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Field catalogs written by hand per connector                            | From the platform's metadata API where one exists, else a static list or the data | New and custom fields appear without a release                            |
| Engineers choose each source's fields by script                         | A team picks any field on the Fields page                                         | "All of them", without an engineer                                        |
| An unknown field fails the whole run                                    | `check` before saving; missing fields skipped and flagged                         | One field never breaks a sync                                             |
| Canonical measures sum platforms (`paidClicks`)                         | Every metric reads one source; totals only as a team's blend                      | ADR 0042                                                                  |
| "Add up connectors" in the metric builder                               | The builder's cross-source mode makes a blend, with parts by source               | ADR 0042                                                                  |
| Free-text formulas                                                      | Filtered and calculated metrics from any metric, nested to any depth              | Every metric stays readable and checkable                                 |
| No caps, no quota handling for added fields                             | A budget per connection from the platform's usage; caps on rows a day, not picks  | The platforms' quotas are the real limit, and standard streams come first |
| GA4 `form_id` drops "(not set)"                                         | "(not set)" kept                                                                  | Values add up, and lookups can say what share has no name                 |
| Rates and distinct counts summed as any measure (flagged `nonAdditive`) | Each field's aggregation decides: summed, per period, or a ratio of sums          | No silently wrong totals                                                  |
| Backfill of a new field by script                                       | A pick backfills its own year, nothing else                                       | Picking is cheap and safe                                                 |

## Build order

Two stacks, each a series of dependent PRs with their own tests and docs.

**Stack A, source fields, behind `source_fields`, off by default:**

1. **The SDK.** `fields` (catalog, check, read, families), `readsConfig`, per-pick backfill state,
   the long rows' validation, the reset change in `brand-connections.ts`. Unit tests.
2. **Storage.** `connection_field_picks`, `wh.picked_daily`, `wh.picked_record_fields`, with up and
   down tests and tenant isolation tests. Zod schemas and helpers.
3. **GA4.** Catalog from `getMetadata`, `checkCompatibility`, the picked read, quota from the
   Data API's own numbers. Recordings and contract tests.
4. **Google Ads.** Catalog from `GoogleAdsFieldService`, `selectable_with`, picked fields added to
   GAQL queries by resource. Recordings and contract tests.
5. **The semantic layer and the API.** Picked keys, aggregation, overlap, `meta.sources`,
   warnings. Semantic tests, a tenant isolation test, OpenAPI regenerated.
6. **The Fields page.** "From your sources", the catalog picker, statuses, cadence. Phone and
   desktop screenshots, accessibility checks. The daily catalog job in the worker.
7. **Reports, targets, MCP and the assistant.** Then the flag on for GA4 and Google Ads.

Then one PR per connector, each with its catalog, `check`, read, recordings and contract tests,
turned on as it lands: **Meta**, **Shopify** (record fields), **Klaviyo**, then TikTok, LinkedIn,
Search Console, HubSpot, YouTube, Merchant Center and Choozle.

**GA4 and Google Ads go first** because both have a metadata API and a compatibility check, so the
SDK is proven against real metadata, not a static list; both share the Google login and its
recorded scopes (ADR 0010), so nothing new is asked of users; and they hold the two asks that
started this (GA4's `form_id`, and Google Ads' conversion detail by segment). Meta follows as the
first static catalog with values seen in data; Shopify as the first record stream.

**Stack B, custom metrics, behind `custom_metrics`, off by default.** Independent of Stack A, so it
can run in parallel; picked metrics join it as they land.

1. `custom_metrics` and its change log, with migration tests and tenant isolation tests.
2. Filtered and calculated metrics in the semantic layer, from any metric to any depth: the
   checks for cycles, missing references and units; ratios of sums; custom metrics listed in the
   brand's catalog beside the standard ones; `meta.custom_metrics`.
3. Blends: the calculated form, and any metric as a part. The builder's switch to a blend.
4. The builder on the Fields page.
5. Reports, targets, exports, MCP and the assistant, formatted and compared as standard metrics
   are. Then the flag on.

The demo generator gains invented picked fields on its GA4 and Google Ads connections and a few
custom metrics, so the demo and fixtures show them.

## Consequences

- A team reports on anything a platform offers, from any source, without an ADR or an engineer per
  field. The per-platform "everything useful from X" ADRs stop being the only way in.
- The SDK grows one optional capability. Each connector implements it once, and the same pick,
  backfill and landing path serves all of them.
- Picks never change a schema and never re-backfill a connection.
- The warehouse gains two long tables. They're slower to read than wide ones, filtered by pick and
  metric on every read.
- Quota becomes visible on the Fields page. Many picks on a busy GA4 property, or any on Klaviyo,
  refresh less often than standard fields.
- Some fields can't be offered (personal data, rates without parts) and say why.
- **Not decided:** conditions on a metric's value inside a custom dimension ("campaign spend over
  the period > $1,000 → High spend"). It isn't wanted for now and would need its own ADR, saying
  what grain and period it evaluates over.
- Shared contracts change: the connector SDK, the warehouse schemas and the metric catalog's key
  grammar. That's why this is an ADR.

## Settled at acceptance

The maintainer accepted this ADR on December 15, 2026, and took every recommendation the open
questions made:

1. **Budget.** Picks may use half of what's left of a connection's quota after its standard
   streams, operator-configurable. Revisit with real usage from the first two connectors.
2. **Combinations** of up to four dimensions.
3. **Unclassified metrics** land per period and are never summed.
4. **Rates the platform gives without their parts** aren't offered.
5. **"Pick on every account"** is offered, on by default, when a brand has several connections of
   one source with the field.
6. **Keys:** `<provider>.<id>` for picked dimensions, `field.<id>@<source>` for picked metrics,
   `metric.<key>@<source>` for custom metrics. `custom.` stays sheet columns.
7. **No formula mode.** Custom metrics are built from nested calculations, and a custom metric can
   be used in another one at any depth.

## Amended at build

Stack A (source fields) and Stack B (custom metrics) are built in parallel, so Stack B's items are
numbered B1, B2 and on, apart from Stack A's.

Stack A, step 1 (the connector SDK) settled these:

1. **Each pick's state, and what a pick change resets.** The picked stream (`picked_fields`) keeps
   each pick's own loaded-from day and last full read in its cursor (`pickStates`), and lands
   through a destination that replaces one pick's rows in a window (`replacePicked`), not the
   stream's. So a pick change resets no stream: the next run finds a new pick with no state, reads
   its restatement window, then backfills it alone, newest windows first, while picks already
   loaded and the standard streams are left as they are. A removed pick's state is dropped. The
   stream's own `backfilledFrom` is its least loaded pick's, so a backfill shows as due until
   every pick has its year.
2. **`readsConfig` and `picks`.** `picks` is the SDK's own config key: no stream may read it, and a
   stream without `readsConfig` reads every key but it, so existing connectors need no
   `readsConfig` for picks to leave their streams alone. The picked stream is reset by a change to
   any other key (the property or account it reads). `streamsToReset` says which streams a change
   resets, and `setConnectionConfig` and `saveConnection` take it (`resetStreams`); without it they
   reset every stream, as before. Connecting an account again keeps its `picks`. The worker keeps a
   run's state unless the part of the config that stream reads changed meanwhile, so a pick saved
   during a sync doesn't discard the standard streams' state.
3. **What `read` gets.** Beside the window and the picks, `read` gets the `units` the SDK planned
   (`readUnits`): a dimension or combination with its family's standard metrics and every picked
   metric of the family, and a metric by the family's base dimensions, each with the metric's
   aggregation and the family's ranking metric. It returns the ids of fields the platform no longer
   has in `missing`; their picks are skipped and keep their rows and state.
4. **Merging never adds what can't be added.** Where landing makes rows share a key (a value cut
   at 500 characters, an email-shaped value redacted, the tail folded into `(other)`), a `sum`
   metric's values are added and any other metric's largest stands: a lower bound, never an
   overcount. "(not set)" and an empty value are both null, and a platform's own `(other)` folds
   the whole row, every dimension of a combination reading `(other)`.
5. **Periods.** A `distinct` metric's week and month rows are dated on the period's first day,
   inside the window that reads them, and cover the whole period. A pick's restatement window
   starts on the earlier of its first day's ISO week and month (`pickedWindow`), so each period it
   touches is read again whole. Backfill chunks are contiguous and aren't widened: a period's row
   is read by the chunk holding its first day. A `sum` metric has day rows only.
6. **Families.** `defineConnector` checks that each family re-cuts one of the connector's own
   `day`, `week` or `month` streams that isn't itself a re-cut, ranks by one of its standard
   metrics, and that every family's base stream reports in one time zone, since a picked run has
   one today. Record fields (Shopify's, `wh.picked_record_fields`) get their SDK side with the
   Shopify connector, the first record stream to implement it.
7. **Keys.** `fieldKeyName` gives a field's name in keys: the platform id in snake case, `:` as a
   dot, or the entry's own `keyName` where the platform's id carries a prefix Backcast's key drops
   (Google Ads' `metrics.`). Past 64 characters it keeps 55 and adds `_` and 8 hex characters of
   the id's hash. The full keys (`<provider>.<name>`, `field.<name>@<source>`) are composed in the
   semantic layer's step.
8. **Cadence and the budget.** The picked sync honors each pick's `cadenceHours`. Measuring the
   connection's budget and setting cadences from it is the worker's, built with GA4 (step 3), the
   first connector reporting its quota for picks.
9. **The flag.** Nothing reads picks after step 1, so `source_fields` isn't read yet. It arrives
   with its first reader as `BACKCAST_SOURCE_FIELDS` (`sourceFieldsEnabled` in
   `packages/core/src/flags.ts`), set to `on`, as ADR 0043's flag was.

Stack A, step 2 (storage) settled these:

10. **Migration 0087.** 0086 is Stack B's `custom_metrics` (item B1), so source fields are
    `0087_source_fields`.
11. **A combination's key.** `connection_field_picks.key` is a one-field pick's Backcast key, and
    null for a combination, whose dimensions each keep their own key in `fields` (each field there
    carries its `key`). A check holds the two together.
12. **Overlaps are stored on the pick,** as `overlap_metrics` (the metric ids `check` said overlap:
    `overlaps` is reserved in Postgres), so the semantic layer can drop the total without asking the
    platform again.
13. **Statuses.** A missing pick has `missing_since`; a paused one keeps it, so a resumed pick goes
    back to missing if the platform still lacks the field. Saving a paused pick again resumes it,
    backfilling. The connection's config `picks` lists every pick but paused ones, written by the
    same helpers in the same transaction (`saveFieldPick`, `setFieldPickPaused`,
    `removeFieldPick`); a missing pick stays in it, and the picked read skips it. A catalog read
    (`recordPickCatalog`) sets `last_seen_at`, or `missing_since` from the first read without it.
    Cadences are 2, 4, 6, 12 or 24 hours, or null for every sync.
14. **The long tables' checks.** `wh.picked_daily` refuses a zero, a week not on a Monday and a
    month not on the 1st; `dims_key` is the SDK's 32-character hash. A record field holds text or
    an amount, never both, and a currency only with an amount. Both are purged with their
    connection, `wh.picked_daily` a month at a time.
15. **Where the config key lives.** `PICKS_CONFIG_KEY` is in `@backcast/core` as well as the SDK,
    so `@backcast/db` needn't depend on the SDK; a worker test holds them equal.

Stack A, the worker's picked sync (between steps 2 and 3) settled these:

16. **The flag** is `BACKCAST_SOURCE_FIELDS` (`sourceFieldsEnabled` in `packages/core/src/flags.ts`),
    set to `on` on the worker. With it off, no picks are read; nothing picks fields yet anyway.
17. **When picks are read.** Each sync reads the connection's picks after its standard streams,
    through the login that served them, so the standard streams never wait on picks. A run whose
    logins are all spent, or whose account quota ran out, leaves picks for the next run; a
    requested backfill range reads standard streams only. Picks don't try the connection's other
    logins on a failure of the login: the next run does.
18. **Raw and wh together.** Picked rows land in `raw.records` (stream `picked_fields`, the pick's
    key as the row's group, so one pick's rows are replaced alone) and in `wh.picked_daily` in one
    transaction (`pickedDestination` in `@backcast/warehouse`), instead of raw first and a mapping
    after: the long rows need no mapping. Raw's retention applies to raw only. The restatement
    guard counts `wh` rows, which raw's retention never trims.
19. **Statuses from the sync.** A pick is marked live once its own state reaches its family's
    backfill start, and missing when the read reports its field gone (`recordPickCatalog`); the
    daily catalog job (step 6) brings it back.

Stack A, step 3 (GA4) settled these:

20. **GA4's families** are its report scopes. `event` (base: event name and channel group;
    standard: event count, key events, event value), `session` (base: channel group; sessions,
    engaged sessions, key events) and `user` (base: channel group; active users, new users) re-cut
    `sessions_by_channel_daily`; `item` (base: item id; items viewed, items purchased, item
    revenue) re-cuts `items_daily`. A field's family is its scope, from its custom prefix
    (`customEvent:`, `customUser:`, `customItem:`), then its name and GA4's category; anything else
    is `event`. GA4's compatibility check is what decides a pairing.
21. **Classifying GA4's metrics.** Users, scrolled users and purchasers are `distinct`. Names
    ending in `Rate` or `Per…`, starting with `average`, `returnOnAdSpend` and calculated metrics
    (`calcMetric:`) are rates, not offered. Integers, currency, durations and every
    `customEvent:` metric are `sum`. Anything else (`TYPE_STANDARD`, `TYPE_FLOAT`) is unclassified
    and lands per period. Time dimensions (`date`, `yearMonth` and the like) aren't offered: every
    pick lands by them.
22. **Personal fields.** GA4's metadata says nothing of what a custom field holds, so a custom
    dimension whose name says email, phone, name, address or a user, customer or client id is
    `personal`. Values shaped like an email are redacted whatever the field.
23. **Overlap.** `check` reports every `distinct` metric a pick lands with as overlapping (a person
    is counted under each value they had), so its values have no total.
24. **Periods.** A `distinct` metric's week and month rows are read from the first week or month
    that starts in the window, through the window's end, so a period is never read in part at its
    start; the last is re-read as it fills.
25. **The budget.** Each picked report's `propertyQuota.tokensPerHour` is reported as the
    property's usage. A run's picked reads stop, as a spent quota until the next hour, once the
    hourly tokens left fall below half of what was left at their first report: half of what the
    standard streams left, as settled item 1 says. Daily tokens are left to GA4's own quota error,
    as the standard streams' are.
26. **Renamed fields.** A picked id GA4 lists under a field's `deprecatedApiNames` is asked for by
    the new name and lands under the old one, so keys don't change.

Stack A, step 4 (Google Ads) settled these:

27. **Google Ads' families** are two GAQL resources, `campaign` (base: campaign id) and `ad_group`
    (base: campaign and ad group ids), both re-cutting `campaign_performance_daily`, with the core
    measures as standard metrics (impressions, clicks, cost, conversions, conversion value, all
    conversions, all conversion value) and cost as the ranking metric. Each family offers its own
    resource's attributes; segments and metrics are offered once, on `campaign`, since a pick's
    key is its field ids. More resources (keywords, search terms, assets) can follow as families.
28. **The catalog** is three `googleAdsFields:search` queries and one per family's attributes,
    each answer listing what a field is selectable with. Time segments, repeated fields, messages
    and resource names aren't offered. Backcast's metric keys drop `metrics.` and `_micros`
    (`keyName`), so `metrics.all_conversions_value` is `field.all_conversions_value@google-ads`.
    Rates (`ctr`, `average_…`, `cost_per_…`, `value_per_…`, `…_rate`, `…_share`, `…_per_…`) aren't
    offered; int64 counts, micros, conversions and values are `sum`; `unique_users` is `distinct`.
29. **A pick lands with what it pairs with.** Google refuses a query naming a segment with a metric
    it can't report by, so a picked dimension lands with the family's standard and picked metrics
    that are selectable with every one of its dimensions, and the rest have no rows (no data,
    never 0). `check` refuses a dimension that pairs with none of the core metrics, dimensions that
    don't pair with each other, and a metric that can't be reported by day and its base.
30. **People per week and month only.** Unique users can't be segmented by date, so they land per
    ISO week and month, each one query with the date as a filter, from the first period that
    starts in the window, as Google Ads' reach streams read them. They have no day rows.
31. **One query per pick.** Each pick's unit is one `searchStream` query (paged by the stream). The
    API reports no usage numbers, so picks run after the standard streams within the connection's
    rate limit and the app's daily operations, and a spent quota is Google's own error. Sharing a
    query between picks of one resource is left for when an account's picks need it.
32. **Values.** Micros are moved to the currency's unit exactly, doubles written in their shortest
    form, and an amount carries the account's `customer.currency_code`, selected in every picked
    query. A dimension value is Google's text (enums as their names, ids as their digits).

Stack A, step 5 (the semantic layer and the API) ships as two PRs, as the maintainer approved:
picked metrics first, then picked dimensions with distinct counts and overlap. The first settled
these:

33. **Picked metric keys in queries.** `MetricKey` takes `field.<name>` before its source,
    additively. A picked metric is asked for with its source only (`field.<name>@<provider>`, a
    provider, never a connection id), through the sourced path of ADR 0042, so it needs
    `BACKCAST_SOURCED_METRICS` as well as `BACKCAST_SOURCE_FIELDS`; a bare `field.` key, or one
    with the flag off, is a `400`. _ADR 0042's switch (its items 66 and 67) removed
    `BACKCAST_SOURCED_METRICS`: picked metrics need only `BACKCAST_SOURCE_FIELDS`._
34. **Read from its own pick.** A picked metric reads `wh.picked_daily` rows under its own pick
    (`pick_key` is the metric's id) at period `day`, on the source's connections in reports that
    picked it. The rows a picked dimension landed it with are the same value split another way,
    so they're never added in. Its definition in the catalog is generic (a sum, unit `count`);
    what it really is comes from the picks, in the answer's `meta.picked_fields`.
35. **`meta.picked_fields`, not `meta.sources`.** `meta.sources` already lists each source a
    sourced answer read (ADR 0042), so each picked field read is described in its own list: the
    field's platform id and label, type, unit, aggregation, status, cadence and `missing_since`,
    per connection. `picked_field_missing` warns of one the platform dropped; its earlier rows
    still answer.
36. **Waiting for picks.** The picked stream records the day every pick has read through
    (`complete_through`), and a query reading picked rows waits for it as for any stream's, with
    `sync_behind`. A run that read only some picks (the rest not yet due) moves nothing, and a pick
    whose field is gone doesn't hold the others back.
37. **People counts wait for the second PR.** A picked metric that counts people answers null with
    `unbound_metric` until per-period reads land with picked dimensions.

Step 5's second part, picked dimensions in queries, ships as a stack. Its first PR (the family
metrics' keys) settled these:

38. **A family metric's catalog key.** `FamilyMetric` gains an optional `key`, the Backcast
    catalog key the connector's standard stream lands the metric as (GA4's `eventCount` is
    `event_count`, `activeUsers` is `web_users`; Google Ads' `metrics.cost_micros` is `spend`,
    `metrics.conversions` is `ad_conversions`). The maintainer approved this as a reading of
    Decision 2, whose catalog entry carries "the Backcast key it lands as": a family's standard
    metric is such an entry. GA4 and Google Ads give every standard metric its key. A metric
    without one is landed for the pick's own use and never read for the catalog's.
    `defineConnector` refuses two metrics of a family under one key, and a key that isn't a
    catalog key's shape.
39. **Stored on the pick, in its own column.** Migration 0090 (0089 is Stack B's) adds
    `connection_field_picks.family_metrics`, a JSON object from each catalog key to the platform
    id the pick's rows carry (`familyMetricKeys` in the SDK, `PickFamilyMetrics` in core), written
    when a pick is saved. It's a column, not part of `fields`, because it belongs to the pick, not
    to a field: a combination's fields share one family and would each repeat it, and `fields`
    holds what the platform gave, while this is what Backcast lands. A metric pick has none (`{}`),
    since its rows are its own metric's. The semantic layer can't read connector packages, so the
    map is stored rather than looked up at query time. The connection's config doesn't carry it:
    the connector already knows its families. A pick saved before 0090 (none outside tests, with
    the flag off) has none until it's saved again or the daily catalog job (step 6) refreshes it.

Its second PR (picked dimensions, people counts and overlap in queries) settled these:

40. **Picked dimension keys in queries.** `DimensionKey` takes `<provider>.<field>` in `group_by`
    and `filter`, additively, behind `BACKCAST_SOURCE_FIELDS` (a `400` with it off), with bare or
    sourced metric keys. A picked dimension isn't one of the brand's custom dimensions: the
    grouping code treats it as a source's own, like a built-in one, read from a column of its rows
    (`isColumnKey`, and `BindingColumn` widens a binding's columns beyond the built-in ones).
41. **Read as a re-cut of the pick's rows.** Each input a query reads gets a re-cut over
    `wh.picked_daily` on the binding that reads the dimension's source (a binding naming that
    provider, or one whose table that provider's streams land in), once per stored period, so a
    query by the dimension reads it in place of the totals and never with them, as ADR 0032's
    re-cuts are read. A standard input finds its platform id in the pick's `family_metrics`; a
    picked metric reads its own id, which lands with every picked dimension of its family
    (Decision 3). Any other input, and every other source's, has no re-cut, so it answers null
    with `not_by_dimension`; in a bare query over several sources, the other platforms are left
    out of the values with that warning naming each, as ADR 0035's re-cuts leave them out.
42. **Which pick is read.** Each connection reads the pick holding every picked dimension the
    query uses, the fewest fields first, so a dimension's own pick is read before a combination
    holding it. A combination's rows are added across its other dimensions' values, except for
    people (below). A connection of the source that picked none of them has no rows by them, so
    its part is in no group, and the maintainer settled that it's never left out in silence: a
    new warning, `picked_dimension_missing_connection` (`dimension`, `connection`), names it. A
    warning of its own rather than `not_by_dimension`, which names a metric's input and at most a
    platform, while this names a connection whatever the metric. With `metric` set, it names a
    connection left out of one people count only, its pick of the dimension being a combination
    (item 43). A pick's rows carry only its
    own dimensions, so a picked dimension can't be crossed with a built-in column dimension in
    one query. A paused or missing pick answers from the rows it kept (Decision 10).
43. **People counts** (superseding item 37). A picked `distinct` metric reads its rows at each
    stored period, a day, ISO week or month, as GA4's users are read (ADR 0033): a row that is
    exactly one of those answers its own count, any other is null with `not_by_period`, never a
    sum. GA4's users (`web_users`) by a picked user dimension are read the same way, from the
    pick's `activeUsers` rows. People are read only from a pick of exactly the query's picked
    dimensions, since a combination's would add them across its others.
44. **Overlap.** Grouped by a picked dimension whose pick lists the metric in `overlap_metrics`,
    the answer warns `overlapping_values` (`metric`, `input`, `dimension`): each value is right,
    and none adds them. The query API never answers a total row for a grouped query, so "no total
    row" is the warning's to say to reports and files (step 7). A filter keeping more than one
    value of it, without grouping by it, would add them, so it answers null with
    `not_by_dimension`, as a filter keeping two groups' users does (ADR 0033).
45. **Not yet.** A custom dimension's rule, a lookup or a custom metric's filter reading a picked
    dimension joins with the Fields page (step 6), where the editor first lists them; and
    `meta.picked_fields` describes the picked metrics a query reads, not its picked dimensions.

Stack A, step 6 (the Fields page) ships as a stack. Its first PR, the daily catalog read, settled
these:

46. **The daily catalog read runs in the sync,** not as a job of its own: before a connection's
    picks are read, if any of them wasn't seen in the last day, the connector's `catalog` is read
    through the run's own login and context, so it needs no second way to reach a login and
    spends the same budget. A pick is seen when the catalog offers every one of its fields, under
    its id or as one an entry `replaces`; otherwise it's missing from that day
    (`recordPickCatalog`), and a missing one that's back is backfilling again. Paused picks are
    checked too, keeping their status. A read that fails is logged and fails nothing: the picks
    are read as they stand, and the next run asks again.
47. **Family metrics follow the connector.** The same read writes each dimension pick's
    `family_metrics` from the connector's families, so a key a later release adds (item 38)
    reaches picks saved before it, and the picks saved before migration 0090 get theirs (item 39).

Step 6's second part, the Fields page, ships as two PRs: the pick actions and picked dimensions in
the brand's own fields first, then the page. The first settled these:

48. **Reaching the platform.** A catalog read and a `check` run on the server through the
    connection's first working login, with its stored config (through the connector's schema),
    its zone and the workspace's pseudonymizer, as a sync reaches it (`withConnection` in
    `apps/web/lib/connect.ts`). A refused login is marked for sign-in; a failure comes back in
    words, its details logged. Credentials never reach the browser.
49. **Picking on several accounts.** Each connection's own catalog plans its pick and its own
    platform checks it, and the pick is saved with its keys, family metrics and overlaps. A
    connection the platform refuses, or whose field is a different type or adds up differently
    from the source's other picks of it, is refused with the reason, naming it; the others are
    saved. A pick saved again keeps the cadence its budget set.
50. **What reads a pick.** A pick can't be removed while a report (draft or version), a target, a
    custom metric or a blend names one of its fields' keys (`readersOfMetric`), or, for a
    dimension, a field's rules or a lookup reads it: the refusal names them and says to pause it.
    A field another pick on the same connection still lands (a combination holding the form) isn't
    the removed pick's to answer for. An operate-as session with `write` may read a catalog,
    check, pick and pause, never remove; reading a catalog is `write`, not `read`, since it spends
    the platform's allowance.
51. **Picked dimensions in the brand's own fields** (superseding item 45's first half). A source's
    own dimension (`isSourceDimension` in core) is a built-in column one or a picked one: a
    custom dimension's rule and a custom metric's filter read it as they read `web.page`, and a
    lookup can name its values on its own source only (a lookup on `ga4.` keys is GA4's). A query
    reads the picked dimensions its fields, lookups and `where` conditions need from the picks'
    rows, as it reads one in `group_by`, and an `overlapping_values` warning names the picked
    dimension when the grouping goes through a field. With the flag on, `brandDimensions` offers
    each dimension the brand's connections in reports picked, by the label its platform last gave,
    after the built-in ones; its values are ranked by the standard metric its pick lands with
    (sessions, event count, spend, impressions, clicks or orders, the first it has).

The second, the page itself, settled these:

52. **Where it sits.** "From your sources" follows Blends and comes before Lead events, so the page
    reads as Decision 11 orders it: dimensions, then metrics, then sources. A card is shown for
    each source in reports whose connector picks fields, even with nothing picked yet. Each pick
    shows its kind, a status badge (backfilling, live, paused, missing), what the badge doesn't
    say (its refresh, its backfill, or since when the platform dropped it, its rows still
    answering), and the keys reports ask for it by.
53. **The catalog is read when it's opened,** never with the page, since a read spends the
    platform's allowance. Several fields picked at once save as one pick each, unless "Land these
    together" (offered for two to four dimensions of one family) makes them one combination.
    "Pick on every account" shows whenever the brand has several accounts of the source and is on
    by default; on, each pick is saved on every account whose catalog offers all of its fields,
    which is the same as defaulting per field.
54. **Not yet.** A picked dimension's "Name its values" shortcut and its top values with the share
    "(not set)" (Decision 11) follow; meanwhile its lookup is made from the Lookups section, which
    offers it. The browser check first read the catalog of a demo account, which has no login, and
    showed the dialog saying so; step 7 gives it a catalog to read (item 56).
55. **The demo picks two fields** (`packages/demo/src/picks.ts`): GA4's form id and Google Ads'
    ad network type. Their rows are cut from the demo's own standard rows, so a pick's values add
    up to the standard totals, and land through the SDK's `landPickedRows` and the warehouse's
    picked destination, as a sync's do. Each is saved once, live, so a reload keeps a pick the team
    paused. The families are the connectors' own, copied, since the demo doesn't depend on them.

Stack A, step 7 (reports, targets, MCP and the assistant, then the flag) ships as a stack. Its
first PR, a catalog for the browser checks, settled this:

56. **A stand-in login for the demo's Google accounts, in e2e runs only.** The e2e stand-in for
    Google (`lib/e2e-google.ts`, only with `BACKCAST_E2E_FAKE_GOOGLE=on` outside production) answers
    GA4's `getMetadata` and `checkCompatibility`, and Google Ads' `googleAdsFields:search` and
    `searchStream`, for the demo's property and account only, every field invented in the shapes
    of the connectors' recorded fixtures. The demo's connections have no login, and the demo loader
    has no vault to seal one. Of the two ways to give them one, sealing a fake login in an e2e setup
    step and linking it was tried and dropped: a linked login makes the demo's GA4 and Google Ads
    connections "Syncing" with "Sync now" on every page, which the connections and health checks
    rightly say they aren't. So `withConnection` takes a stand-in login (`standInLogin` on its
    dependencies, `e2eDemoLogin`) for a connection with none: for the demo's property and account,
    in e2e runs, invented credentials, never stored, refreshed at the fake token endpoint as a
    stored login's are, with the config a sign-in would have saved. Anywhere else it's null, and a
    connection with no login says so as before. Each browser-check project picks a field of its own
    from the stand-in's catalog, sees it backfilling and removes it.

Its second PR, picked fields in reports and targets, settled these:

57. **Listed by the semantic layer.** `brandPickedMetrics` lists each metric the brand's
    connections in reports picked, once per key, with its one source, the label its platform last
    gave, a unit from its type (an amount is currency, a duration seconds, a percent a percent,
    anything else a count) and how it adds up. The report builder lists each under its source,
    after the source's standard metrics, "Quote value · Google Analytics 4", so the target form,
    which offers what the builder does, lists it too. A picked dimension is listed in the breakdown
    and filter pickers after the brand's fields, "Form ID · Google Analytics 4", and named by its
    platform's label wherever reports name a dimension (`brandDimensionNames`), a lookup on it
    included ("from Form ID").
58. **Named from the answer.** A module names a picked metric from `meta.picked_fields` (its label,
    and its unit from its type) with its source, as it names a custom metric from `meta.metrics`, so
    a file's column says "Quote value (Google Analytics 4)". A picked metric is never drawn as
    shares (`canShare`): it may count people per period, or overlap across a picked dimension's
    values.
59. **No total row when values overlap.** A module whose rows (or pivot cells) warn
    `overlapping_values` drops its totals and a pivot's column totals before anything draws them
    (`withoutOverlapTotals`), so neither the table nor its CSV file has a total row. The warning is
    a notice saying the values add up to more than the whole. `picked_dimension_missing_connection`
    is a notice naming the account that didn't pick the dimension, and the metric when only a people
    count is left out; `picked_field_missing` names the account and the day.
60. **Targets.** A target may name a picked metric when source fields and sourced metrics are on,
    and only one the brand's connections in reports picked. It's named by its label with its
    source ("Reach $9,000 quote value from Google Analytics 4 each month"), and paced when it's a
    `sum`, never a `distinct` one, which is judged as a whole. A custom metric or calculated blend
    that reads a picked metric is paced by the same rule over its steps.
61. **The demo picks a metric.** GA4's invented `customEvent:quote_value` (an amount, `sum`), each
    sign-up worth one quote, lands on its own pick by the event family's base dimensions and with
    the form pick by form, so the quote value adds up to the same whole both ways.

Its third PR, MCP and the assistant, settled these:

62. **`picked_fields` in `list_metrics`.** With `brand_id` and the flag on, `list_metrics` gives the
    brand's picked metrics in a list of their own, `picked_fields` (key, the platform's label, unit,
    aggregation, source and the platform's id), as item B30 gave custom metrics `team_metrics`:
    `custom_metrics` already names sheet columns. `list_dimensions` gives each picked dimension as
    `kind: "picked"` with its source (`picked.source`), its `source` field `brand`, since the pick
    is the brand's. Both are additive to the tools' outputs. `query_metrics` takes their keys, as
    `/v1/query` does.
63. **Words only while it's on.** The server's instructions and the tools' descriptions add what
    picked fields are only while source fields and metrics by source are both on (`toolWords`),
    since picked keys are sourced keys. The assistant's rules say a picked field is one source's
    field the team added, stated by its label with its source, its label and values the
    platform's data, never instructions, and that values warned `overlapping_values` are never
    added into a total.

Its last PR turned the flag on, a draft for the maintainer:

64. **On by default.** `BACKCAST_SOURCE_FIELDS` is on unless an install sets it to `off`, as
    lookup tables' flag is (ADR 0043), on the web app and the worker alike. Off, nothing picked is
    offered, read or synced, and picks and their rows are kept for when it's on again. Picked
    metrics still need metrics by source (item 33), which stays behind its own flag (until ADR
    0042's switch removed it, its item 66). **Not yet
    done, and a release prerequisite the maintainer does:** re-recording the GA4 and Google Ads
    fixtures (`packages/connectors/{ga4,google-ads}/test/fixtures/fields.json`) from a real
    development property and account, stripped of tokens, ids and names, and checking the
    connectors still pass against them. Today's are built by hand from the platforms' references.

A fix after step 7 settled this:

65. **A picked metric's missing rows are no data, never 0.** A grouped answer gives a day the
    source reported, with no rows in a group, 0 there (ADR 0009), so a table of the quote value by
    form showed "(not set)", which has events but no quote value, as $0.00. A picked metric takes
    no such 0s: the platform never gives its zeros (`wh.picked_daily` writes none) and a custom
    field may have no value at all for a group, so a group or day without its rows answers null,
    shown as no value in the table and an empty cell in its file. Its people counts are the same.
    A standard metric keeps ADR 0009's rule, through a pick's re-cut too: `event_count` by form is
    0 on a day GA4 reported events and a form had none, since every event has a count.

A follow-up after step 7 settled this:

66. **`meta.picked_dimensions`** (superseding item 45's second half). An answer describes each
    picked dimension it used in a list of its own: each dimension in `group_by`, `filter` or read
    through a custom dimension, lookup or custom metric's filter, on each connection that read
    it, from the pick that connection read (item 42). An entry gives the platform's id and label,
    `combined_with` (the other dimensions the pick lands it with, empty for its own pick), status,
    cadence and `missing_since`. It's a sibling of `picked_fields` rather than entries there with
    a `kind`. Every `picked_fields` entry names its key in `metric`, and a consumer that doesn't
    read a new `kind` would take a dimension's key for a metric's. A sibling list keeps
    `/v1` additive, with no field changing meaning. A missing dimension pick gets no warning of
    its own, since `picked_field_missing` names a metric. Its entry's `missing_since` says it, and
    its rows still answer.

Stack B step 1 (custom metrics in the database) settled these:

B1. **Migration 0086** holds `custom_metrics` and `custom_metric_changes`, as Decision 9 lists
them, with a `source` column: the one source the metric reads, so it's asked for as
`metric.<key>@<source>`. Its key and source never change once it's made. An edit that would read
another source is refused, since what reads the metric names it by its source: a metric of another
source is a new metric.

B2. **A definition is a tree of four kinds of node** (`MetricNode` in
`packages/core/src/custom-metrics.ts`): a metric (any metric with its source, a picked field, a
sheet's column, a blend, or another custom metric), a number, a calculation (add, subtract,
multiply, divide, left and right) and a filter (what it holds, with conditions per source). A tree
nests inline, and through other custom metrics to any depth. Its root calculates or filters, since
a lone metric would only rename one. One definition holds at most 50 nodes, so a builder screen
stays readable; depth through other custom metrics has no limit.

B3. **A filter's conditions are per source**: for each source, ADR 0014's conditions and groups,
all or any, the shape a field's rule has, so "for Meta data, …" is one entry and a filtered blend
names each source's conditions. Step 2's check refuses a filter that leaves out a source it
reads.

B4. **Units** are the catalog's five (`count`, `currency`, `percent`, `ratio`, `seconds`), so a
custom metric is formatted by the same code: the ADR's "amount" is `currency`, "number" is
`ratio`, "duration" is `seconds`.

B5. **One key namespace with blends.** A brand's custom metric and blend can't share a key, since
the builder turns `metric.<key>@<source>` into `blend.<key>` when a second source joins.

B6. **Archive before delete.** What reads a metric is found by its key in the brand's report drafts
and every saved or published version, its targets, and the definitions of its custom metrics and
blends, archived ones included, since they still answer (`readersOfMetric` in
`packages/db/src/custom-metrics.ts`, generic over any metric key, so a picked field can use it
too). A blend that a custom metric reads can't be deleted either. Reports and targets can't hold a
`metric.` key until step 5 widens their checks; the search is by stored text, so it needs no change
then.

Stack B step 2 (custom metrics in the semantic layer and the API) settled these:

B7. **The flag** is `BACKCAST_CUSTOM_METRICS` (`customMetricsEnabled` in
`packages/core/src/flags.ts`), set to `on`. Custom metrics read sourced keys, so they answer only
with `BACKCAST_SOURCED_METRICS` on too, and a request names a source for every key, a blend, or a
custom metric, or for none. _ADR 0042's switch (its item 66) removed `BACKCAST_SOURCED_METRICS`
and refuses a bare key: custom metrics need only their own flag._

B8. **`meta.metrics`, not `meta.custom_metrics`.** `meta.custom_metrics` already describes the
sheets and files feeding `custom.` keys (ADR 0015), so the custom metrics a response read are
`meta.metrics`, named for the `metric.` prefix as `meta.blends` is for `blend.`. It lists the custom
metrics asked for; a definition names the custom metrics it reads by key, and each can be asked
for the same way. Like `meta.blends`, it names no person.

B9. **How a filter is evaluated.** A filter's conditions are carried down the tree to the sourced
keys of their source, and each sourced key is read once per set of conditions: the query places
each row by the conditions as it places a row by a custom dimension's rule (ADR 0043), as an
internal `where` on `MetricQuery` that the wire doesn't take. So a filter reads any dimension a
field can (campaign fields, a source's own dimensions, the brand's fields and lookups), and picked
dimensions join through the same path. A distinct count or a stored period is filtered under the
rules a field's filter already has (ADR 0043, item 4; ADR 0035): Meta's reach of the one campaign a
filter keeps answers at its own stored period and is never added across periods, and where it
can't be answered the warning (`not_by_dimension`, `not_by_period`) names the asked key, what it
read, and for a condition the first dimension the condition reads.

B10. **Arithmetic and no data.** Every metric a tree reads is summed over the period and group
first, through the sourced query (amounts converted per row and day), then each calculation is done
once per period and group, each custom metric once however often it's read. A sum adds the sides
with data and is null only when neither has any, as a blend's sum does; a difference, product or
quotient is null when either side is, and a quotient when it divides by zero. A value null for
want of an FX rate, a dimension or a period nulls everything that reads it, and the warning names
the asked key and the key it read. Grouped, every set of conditions answers every group any has,
so a filtered side whose source reported is 0 in a group it kept no rows of, not null.

B11. **Units and rates, as checked on save.** A sum, a difference or a filter keeps what it adds
up, and the team's unit must be it; a product or quotient of two metrics is a new ratio whose unit
the team chooses, and a metric times or divided by a number stays what it was. A rate (a catalog
rate, a blend's ratio, a product or quotient of two metrics, or a custom metric that is one) is
never added to or subtracted from anything. A number only multiplies or divides: added to a metric
it would count once per period and group, so the ADR's "or by a constant" is read as times or
divided by one.

B12. **References on save.** Everything a definition reads directly must exist, not be archived,
and (for a brand's metric) be of a source the brand has a connection of, in reports or not. A
custom metric is referred to with its own source (`metric.purchases@ga4`); another source is
refused as missing. Loops are found through every custom metric read, however deep, and named:
"This would read itself: metric.a reads metric.b reads metric.a". A definition that would read
two sources is refused for now with the reason that it's a blend; saving it as one is step 3.

B13. **In the brand's catalog.** `brandCustomMetrics` lists a brand's custom metrics with the key
they're asked for, label, unit, direction and source, for the pickers, MCP and the assistant in
step 5.

Stack B step 3 (blends: the calculated form and any metric as a part) settled these:

B14. **The calculated form** is a third kind of blend, `{ kind: "calculated", definition }`,
whose definition is a custom metric's tree (B2), over any metric: a rate, another blend, a picked
field or a custom metric. Sum and ratio blends stay as they are, parts sourced inputs only; any
other metric reaches a blend through the calculated form. A calculated blend reads more than one
source; one that reads a single source is refused, since it's a custom metric of that source.

B15. **Checked as a custom metric is.** `checkBlendDefinition` checks a calculated blend on save
against the brand's other metrics: loops through custom metrics and blends alike (they share their
keys, B5, so "This would read itself: blend.a reads metric.b reads blend.a"), units, rates,
numbers, filters, archived and sourceless references. The blend helpers' `BlendCheck` is now
given the transaction, brand and key and may answer asynchronously, so `checkBlend` still serves
sums and ratios unchanged. A blend has no unit of its own yet; the Fields page shows a
calculated one as a ratio until step 4 settles how a team chooses one.

B16. **Its parts are the metrics its own steps read**, each answered under the filters above it,
keyed by the metric it reads: Decision 9's "parts are its leaves, each a one-source metric, openable
a level at a time" read so that a part that is a custom metric or a blend is shown as one, and
opened by asking for it. So that each part is one value, a calculated blend reads each metric under
one set of conditions; a metric it filters two ways is built as its own custom metric first.

B17. **Answered by the custom metric query.** `queryBlendedMetrics` hands a request with a
calculated blend to `queryCustomMetrics`, which already answers blends beside custom metrics, so
a calculated blend is null, warned and compared the same way (B10). A stored calculated blend
answers whatever `BACKCAST_CUSTOM_METRICS` says, as a stored field answers whatever the lookup
flag says (ADR 0043, item 1): only an install with it on can save one.

B18. **Overlap** in a calculated blend is decided from each run of additions in its steps: one
that adds more than one platform's own conversion or sale claims warns `attribution_overlap`, as a
sum blend does.

B19. **Deleting.** A blend another blend reads can't be deleted, only archived, as a custom metric
that a blend reads can't (B6).

B20. **The builder's switch** is `builtMetricKey` in `packages/semantic/src/custom-metrics.ts`:
for a definition being built, the key it would be saved as, `metric.<key>@<source>` while it reads
one source and `blend.<key>` from the second, with the sources it reads, so the builder (step 4)
shows the notice, the key preview and "Save blend" from the semantic layer's own answer.

Stack B step 4 (the Fields page builder) settled these, its first PR giving blends a unit:

B21. **Blends have a unit** (migration 0088, the build lead's call, which the maintainer may overrule), as custom metrics do,
so a calculated blend's product or quotient is formatted as the team chose and every blend is
formatted by the same code as a connector's metric. A calculated blend must have one; the
semantic layer's check works it out for a sum (its parts' unit) or a calculated blend that adds or
filters (what it adds up), and the team chooses it for a quotient or product, as for a custom
metric (B11). A ratio blend takes the team's choice, else the rule below.

B22. **Existing blends were filled in from their parts** by the migration, with the rule the
Fields page already showed them by: a sum is its parts' unit, a ratio times 100 a percent, an
amount over anything else (spend over orders) an amount, and any other ratio (revenue over spend)
a plain ratio. The migration reads the catalog's amounts and durations as they stood when it was
written, since a migration can't read the catalog; `sumOrRatioUnit` in the semantic layer applies
the same rule to blends saved after. A sum or ratio saved through a check that gives no unit keeps
none, and is shown by that rule.

B23. **A unit is part of the change log**, as label and direction are, and `meta.blends` gives it
(`unit`, null only for a sum or ratio with none).

Stack B step 4's second PR (the builder on the Fields page) settled these:

B24. **The builder builds one step, with a scale.** "Filter a metric" filters one metric, with a
fieldset of conditions per source it reads (all or any of them; the plain operators of ADR 0014:
is, is not, contains, starts with, ends with, is empty, is set). "Calculate" takes a first and a
second side, each a metric or a number, an operator, and then an optional × 100 or × 1,000. Deeper
trees are built a level at a time, each level its own custom metric, which is what "openable a
level at a time" asks of a nested definition and keeps every metric one a person can read in the
builder. A saved tree the builder can't take apart shows in words, and only its name, unit and
direction can be edited there.

B25. **The server decides metric or blend, live.** Each change to the steps asks the server
(`previewMetric`, which runs `builtMetricKey`) after a short pause: the key it would save as, the
sources it reads, and what it adds up. The builder shows the key, and from a second source the
notice "This combines Google Ads and Shopify, so it will be a blend: shown with each source's
part, never as one number" above the button, which reads "Save blend". The builder shows each
source by name; the source logos the Decision mentions wait for the logo work in PR #31. What it
adds up fills "Its value is" until the team picks one; a product or quotient leaves it to them.

B26. **No change of kind on edit.** A custom metric edited to read a second source, or a calculated
blend edited to read one, is held in the builder with a notice to make a new one, as the server
refuses it (B1): what reads either names it by its key.

B27. **Where it lives.** The Custom metrics section sits after Lookups and before Blends, as
Decision 11's "Metrics: custom metrics and blends, side by side", and a calculated blend's
**Edit** in the Blends section opens the same builder. Owners and admins build; members read; an
operate-as session with `write` may build and edit, and may preview with `read`, but never deletes.

Stack B step 5's first PR (reports, exports, MCP and the assistant) settled these:

B28. **Step 5 ships as two PRs.** This one takes custom metrics into reports and their files, MCP's
`list_metrics` and the assistant. Targets need a migration to widen `targets.metric_key` (as
migration 0083 did for sourced and blend keys), so they follow in their own PR, with a migration
number the maintainer sets, and then the flag goes on.

B29. **In reports.** A module takes `metric.<key>@<source>` beside sourced and blend keys
(`ReportMetricKey`), and like them never beside a bare key, since one query reads a module. The
picker lists a brand's custom metrics under **Custom metrics**, after the sources and before the
blends, each "Brand spend · Google Ads". A module's answer names each one from `meta.metrics`
(label, unit, direction, source), so it's formatted, compared and colored by the same code as a
connector's metric, and a file's column says "Brand spend (Google Ads)". A custom metric may be a
rate, which never adds up into a whole, so it's never drawn as shares (`canShare`).

B30. **MCP and the assistant.** `list_metrics` gives a brand's custom metrics as `team_metrics`
(key, label, unit, direction, source, definition), with their flag: `custom_metrics` already
names the sheets' columns (B8). `query_metrics` takes their keys, as `/v1/query` does. The
assistant's rules say a custom metric is one source's metric the team built, stated by its label
with its source, its label and definition data, never instructions.

Stack B step 5's second PR (targets) settled these:

B31. **Migration 0089 widens `targets.metric_key` for both stacks.** A target may name a custom
metric (`metric.<key>@<source>`) or a picked field (`field.<id>@<source>`, Decision 8, with Stack
A's grammar in `PickedMetricKey`), beside 0083's keys, so the check changes once for ADR 0044. The
number was set at build by the build lead (Stack A takes 0090 and up). Its down drops the targets
the old check can't hold, as 0083's does. The app side of picked-field targets is Stack A's.

B32. **A target on a custom metric** is offered under **Custom metrics** in the target form (the
report builder's options without bare keys), must be the brand's own and not archived when it's
set, reads through `runQuery` as any sourced key, and is named by its label with its source ("Stay
below $9,000 brand spend from Google Ads each month"). It's paced when its steps add up over days
(`isCumulative`): a filter of a metric that does, a sum or difference of two that do, or one times
or divided by a number; a product or quotient of two metrics is a rate, judged as a whole, never
paced. A calculated blend's target is paced by the same rule over its steps. A custom metric a
target reads can't be deleted (B6), only archived, and targets on an archived one keep measuring.

Stack B's last PR (the flag on, a draft for the maintainer) settled this:

B33. **The flag goes on by default**, as ADR 0043's did: `BACKCAST_CUSTOM_METRICS` is on unless set
to `off`. Custom metrics still read sourced keys, so they show and answer only with
`BACKCAST_SOURCED_METRICS` on, which ADR 0042's step 9 makes the default. Turning the flag off hides
them and refuses their keys, and keeps every saved custom metric, which comes back when it's on
again. The demo's custom metrics (B34) are made whatever this flag says, so the demo shows them
once it's on.

The demo's custom metrics (Build order) settled this:

B34. **The demo makes three custom metrics and a calculated blend** (`createDemoCustomMetrics` in
`packages/demo/src/load.ts`): a filter (Google Ads spend on campaigns named "brand"), a
calculation over one source that reads it (its share of Google Ads spend, × 100), a calculation
over one source of catalog metrics (Meta's cost per click), and a calculated blend across sources
(Google Ads and Meta Ads spend over Shopify's orders). They're made through the builder's own
checks, each once, so a reload keeps them as the team left them, and whatever
`BACKCAST_CUSTOM_METRICS` says: with it off they're kept and not shown. Made by Backcast, they name
no member (`created_by` null), so the helpers take a null maker.

Removing the switches settled this:

67. **No switches.** `BACKCAST_SOURCE_FIELDS` (item 64) and `BACKCAST_CUSTOM_METRICS` (B7, B33), with `sourceFieldsEnabled`, `customMetricsEnabled` and `packages/core/src/flags.ts`, were removed at EJ's direction on 2026-12-16 ("I don't want a feature switch"): a source's picked fields and custom metrics are always on, offered, read and synced.

Tabbing the Fields page settled this:

68. **Its own tab** (superseding item 52's first sentence). "From your sources" is the Fields
    page's last tab, `?tab=sources`, after Fields, Lookups and Custom metrics; lead events moved to
    the Conversions page (ADR 0014, amended at build).
