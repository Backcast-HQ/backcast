# 0042. Backcast never blends sources

- Status: Accepted (2026-12-14)
- Amended by: [0045](0045-custom-metrics-replace-blends.md) (blends go; a custom metric may read
  any sources)
- Amends: [0009](0009-semantic-layer-and-query-api.md) (every metric reads one source, named in
  its key; `revenue_scope` gives way to the source; `attribution_overlap` only on a blend),
  [0011](0011-engagements-and-efforts.md) (a target reads one source or a blend),
  [0013](0013-leads-are-chosen-key-events.md) (cost per lead is a blend),
  [0014](0014-custom-dimensions.md) (the Fields page gains blends),
  [0015](0015-custom-data.md) (each sheet, file or HTTP request connection is its own source, so
  the same header in two sheets is two metrics, not one),
  [0016](0016-purchases-are-chosen-conversion-actions.md) (chosen purchases are read per platform),
  [0019](0019-reports-and-the-report-builder.md) (starters, totals and the Dashboard),
  [0021](0021-mcp-server.md) and [0024](0024-ai-assistant.md) (tools name sources),
  [0022](0022-organic-local-merchant-crm-seo-facts.md),
  [0023](0023-paid-ad-engagement.md), [0032](0032-breakdowns-and-landed-metrics.md) and
  [0035](0035-ad-platform-detail.md) (inputs bound across platforms are read per platform). Adds
  a source to the metric catalog ([0004](0004-core-data-model.md)). Revises
  [0026](0026-email-rates-over-engaged-deliveries.md) in place, accepted with it.
- Date: 2026-12-14

## Context

The maintainer decided this, and this ADR records it:

> The user can choose to blend data in our fields area, but we shouldn't EVER combine data from
> different sources on our own.

Asked whether that covers like-for-like counts, such as ad spend and impressions summed across
Google, Meta, TikTok and LinkedIn, the maintainer said yes, everything. The cross-platform totals
Backcast shows today are "a grave mistake", and "no one wants a black box of blended data."

This ADR doesn't argue the rule. It says what Backcast combines today, how every metric gets one
source, how a team blends sources itself, and how existing reports and targets move over.

### What a source is

A source is a **provider**: the platform a connector reads, such as `meta-ads`, `google-ads`,
`shopify` or `ga4`. Several ad accounts, stores or properties of one provider for one brand are
one source, and their rows add up as they do today (ADR 0002). Adding two Meta accounts is still
Meta's spend, and two Shopify stores are still Shopify's sales. Every reader can always break a
source down by its connections (account, store or property), and amounts convert to the brand's
currency per row and day, as today.

For a **generic connector** (Google Sheets, CSV, and the HTTP request connector of ADR 0027), the
source is the **connection**. The provider there is only how the numbers arrived: two sheets say
nothing about each other's meaning, unit or currency, which is why ADR 0015 already warns when it
adds them (`custom_metric_mixed_sources`). This amends ADR 0015: the same header in two sheets is
two metrics, one per connection, and adding them is a blend.

These stay one source, though they may look like more:

- Klaviyo's campaigns and flows: two tables of one platform, disjoint (ADR 0009).
- Google Ads across Search, YouTube, Display and Performance Max inventory, and Choozle across the
  exchanges it buys on. Each is one platform's own report.
- GA4's sessions from every channel. GA4 counts them itself; Backcast adds nothing.
- Shopify's sales across sales channels (online, point of sale) and across a brand's stores.

### The audit: where Backcast combines sources today

References are to `main` at 091b87f.

**Catalog inputs bound across several providers.** `wh.ad_campaign_daily` holds every ad
platform's rows. An input bound to it with no `providers` reads all of them
(`packages/semantic/src/bindings.ts:298-345`, `adInput`; `AD_PROVIDERS` at `:204-210` lists
Google Ads, Meta, TikTok, LinkedIn and Choozle):

| Input                                                                                                                                    | Where                                  | Sources summed                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------- |
| `impressions`, `clicks`, `spend`                                                                                                         | `bindings.ts:1109-1111`                | Every ad platform in reports                                                             |
| `paid_engagements`, `likes`, `comments`, `shares`, `follows`                                                                             | `:1112-1117`, `:873-885`               | Every ad platform that reports the column (ADR 0023)                                     |
| `video_views`, `video_views_2s`, `video_views_6s`, `thruplays`, `video_p25` to `video_completions`                                       | `:1113`, `:1122-1128`                  | Every ad platform that reports the column (ADR 0035)                                     |
| `all_conversions`, `all_conversion_value`, `view_through_conversions`, `cart_revenue`                                                    | `:1118-1121`, `:887-919`               | Every ad platform that reports the column (ADR 0035)                                     |
| `ad_conversions`, `ad_conversion_value`                                                                                                  | `:1099-1105`, `:1169-1170`             | Google Ads' primary conversions plus Meta's and TikTok's purchases (ADR 0032)            |
| `ad_leads`                                                                                                                               | `:1173`, `:1393-1413`                  | Meta's and LinkedIn's lead forms, plus Google's chosen lead actions (ADR 0032)           |
| `link_clicks`                                                                                                                            | `:1176-1184`                           | Meta's `link_click` action plus LinkedIn's landing page clicks (ADR 0035)                |
| attributed `orders`, `revenue`                                                                                                           | `:1373-1386`                           | The brand's chosen purchase actions on every platform (ADR 0016)                         |
| `delivered`, `opens`, `email_clicks`, `unsubscribes`, `email_recipients`, `email_bounces`, `email_conversions`, `email_conversion_value` | `:708-725`, `:1165-1168`, `:1187-1190` | Every email platform that writes the email tables: Klaviyo today, HubSpot under ADR 0026 |
| `social_*`, `followers_*`, `net_followers`, `followers`                                                                                  | `:1191-1227`                           | Every organic social platform: YouTube today, more under ADR 0022                        |
| `custom.<key>`                                                                                                                           | `:1443-1452`                           | Every sheet or file with a column of that key, of any provider (ADR 0015)                |

The providers that may claim a purchase are listed twice: `PURCHASE_ACTION_PROVIDERS`
(`packages/db/src/purchase-actions.ts:11-17`) and `CONVERSION_PROVIDERS`
(`packages/semantic/src/conversions.ts:33-39`). Both are the five ad platforms. Nothing in them
combines on its own, but they are what lets the Conversions page pick actions on several
platforms into one `orders`.

Inputs that read one provider today, and so combine nothing: GA4's (`:1133-1161`), Search
Console's (`:1162-1164`), Merchant Center's listings (`:1228-1231`), HubSpot's CRM (`:1232-1257`),
Shopify's (`:1258-1331`), Google's search share (`:1129-1132`), Meta's `post_engagements` and
`appointments` (`:1185-1186`), `leads` (GA4 key events, `:1421-1440`) and `reach` (read per
platform and period, never summed, `packages/semantic/src/period.ts:1-10`).

**Rates whose parts come from different sources.** The catalog's rates
(`packages/semantic/src/catalog.ts`) divide inputs. These divide one source by another, or by a
sum of several:

| Rate                                                               | Line       | Parts                                                                                                                                     |
| ------------------------------------------------------------------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `roas` (whole store)                                               | `:351`     | Shopify net sales over every ad platform's spend: blended ROAS, the inverse of MER                                                        |
| `roas` (attributed)                                                | `:351`     | Chosen purchases on some platforms over every platform's spend: not paired                                                                |
| `cost_per_order`                                                   | `:347`     | Every platform's spend over Shopify's orders (or over attributed orders, also unpaired)                                                   |
| `cost_per_new_customer`                                            | `:360`     | Every platform's spend over Shopify's new customer orders                                                                                 |
| `cost_per_lead`                                                    | `:346`     | Every platform's spend over GA4's chosen key events                                                                                       |
| `units_per_order`                                                  | `:353`     | Shopify's units over attributed orders, when the query asks for the attributed scope                                                      |
| `aov` (attributed)                                                 | `:352`     | Chosen purchases' value over their count, across platforms                                                                                |
| `ctr`, `cost_per_click`, `cpm`                                     | `:336-345` | Sums of every ad platform's clicks, impressions and spend                                                                                 |
| The paired ad rates                                                | `:464-525` | Spend over video views, ThruPlays, engagements, ad conversions or ad leads, summed across the platforms that report them (ADR 0023, 0032) |
| `open_rate`, `click_rate`, `unsubscribe_rate`, `email_bounce_rate` | `:371-376` | Sums over every email platform                                                                                                            |

**Overview tiles.** Each kind of business starts from eight tiles (`apps/web/lib/overview.ts:10-23`,
repeated as `headlineMetrics` in `packages/reporting/src/starters.ts:61-78`). Every brand type
shows `spend` and `ctr`, which sum every ad platform. Online stores also show `roas` and
`cost_per_order`, lead generation brands `cost_per_lead` and `clicks`, and "both" `roas` and
`cost_per_lead`. So half of every brand type's tiles combine sources: the cross-source rates
always, even with one ad platform, and the ad sums once a second platform is connected.

**Reports and dashboards.** The starters (`packages/reporting/src/starters.ts`) build on the same
metrics: the monthly report's headline row (`:99`), the Paid media tab's headline, campaigns
table with `totals: true` (`:215-250`), and the Dashboard's KPI row and "Top campaigns" table
(`:462-520`). A campaigns table's totals row adds campaigns of every platform. The "Spend by
platform" donut and bar (`:226-233`, `:491-498`) are the honest views: each bar is one source.

**Targets.** A target names a catalog key (`packages/db/src/schema/goals.ts:160`) and reads the
whole brand, or the efforts it's narrowed to (`reads`, `:50`, `:168`; ADR 0011). A brand-wide
target on `spend`, `roas`, `cost_per_lead` or `ctr` measures a cross-platform total. An effort
with links on several platforms (ADR 0011's "one effort with three links") does too, by the team's
own merge, but the metric still adds the sources by itself.

**Purchases and leads chosen across sources.** The Conversions page lets a team tick purchase
actions on any platform (ADR 0016), and attributed `orders` and `revenue` add them all, with an
`attribution_overlap` warning (`packages/semantic/src/query.ts:257-268`,
`apps/web/app/(app)/w/[slug]/b/[brandId]/conversions/page.tsx:124`). Google's chosen lead actions
join Meta's and LinkedIn's in `ad_leads` (`bindings.ts:1464-1466`, in `resolveInput`), and the
self-crediting inputs carry the same warning (`query.ts:496-509`, `SELF_CREDITED` at `:759-763`).
`leads` reads GA4 only, so its key events combine nothing.

**What the API, MCP server and assistant return.** `POST /v1/query` (`apps/web/app/v1/query/route.ts`)
answers each catalog key as one number, the sum over sources, with no field naming them. The
warnings say some of it after the fact: `attribution_overlap`, `custom_metric_mixed_sources`
(`query.ts:639-646`) and `not_by_dimension` with a `platform`. `group_by: "platform"` splits a
value by provider, but only when asked. The MCP server's `list_metrics`
(`apps/web/lib/mcp/tools.ts:137-153`) lists catalog keys with no sources, and `query_metrics`
and the assistant (`apps/web/lib/assistant/tools.ts`) return the same summed values. The
assistant states them as the brand's numbers.

**Proposed ADRs that would add more.** ADR 0026, as first proposed, added HubSpot's emails to the email
inputs beside Klaviyo's; this ADR rewrites it. ADR 0038 (Proposed) creates a channel field with
default rules and folds channels under 3% of spend into "Other". ADR 0036 (Proposed) already
never adds Semrush and Ahrefs. The Pinterest, Microsoft Ads and Amazon Ads connectors now being
built write `wh.ad_campaign_daily`, so today they would join `spend` the moment they're
connected.

## Decision

### 1. Every metric reads exactly one source

A metric is always asked for, computed and shown with its source. Backcast adds rows of one
source (its accounts, campaigns, days and tables) and never rows of two. The only value made of
more than one source is a **blend**, which a person builds (below).

### 2. In the catalog: a metric and its source

Options considered:

- **A metric per provider in the catalog** (`meta_spend`, `google_ads_spend`). This breaks "a
  metric is defined once": every input and rate is copied per platform, and each new connector
  copies them again. Rejected.
- **A source set once per query** (`source: "meta-ads"` on the request). A report module, a KPI
  row or a target compares sources side by side, and a blend needs several. Rejected.
- **A metric that always names its source.** Chosen.

A metric stays defined once in the catalog. It's asked for as a **sourced key**:
`<metric>@<source>`, such as `spend@meta-ads`, `revenue@shopify` or `open_rate@klaviyo`. For a
generic connector the source is the connection: `custom.offline_leads@<connection id>`.

- **Which sources a metric has comes from its bindings.** Each binding names the provider it reads
  (most already do, ADR 0032). An input's sources are the providers it's bound on. A rate's
  sources are those where both of its parts are bound, so `roas@meta-ads` is Meta's attributed
  revenue over Meta's spend, and both parts read Meta only. A binding test fails if a binding
  names no provider, as it fails today if an input is neither bound nor listed as unbound.
- **A rate with no single source leaves the catalog's sourced metrics.** `cost_per_lead` (ad spend
  over GA4 leads), `cost_per_new_customer`, whole-store `roas` and whole-store `cost_per_order`
  have no source where both parts are bound. They become ready-made blends (below), never values
  Backcast makes on its own.
- **The source replaces the revenue scope.** `revenue@shopify` is whole-store revenue;
  `revenue@meta-ads` is Meta's chosen purchases (ADR 0016). `revenue_scope` is no longer needed
  to say which. `revenue_basis` (net or gross) stays, for Shopify.
- **Every key names its source, with no bare aliases.** `sessions@ga4`, not `sessions`, even
  for metrics only one provider has today. A bare key, whether it resolved to the brand's only
  source or to a source fixed in the catalog, would let a future connector join it silently.
- **Pairing stays within the source.** A paired rate (ADR 0023) still reads only the rows that
  report its pairing input. Pairing by platform (ADR 0032) becomes trivial: one source, one
  platform.
- **Connections stay visible.** A sourced metric splits by connection (the account, store or
  property it came from) everywhere it splits by anything, through a built-in `connection`
  breakdown beside `platform`.
- **No data stays per source.** `spend@google-ads` for a brand with no Google Ads connection in
  reports is no data, with an `unbound_metric` warning saying the brand has no such source, never 0.

### 3. Showing the source everywhere

Nothing shows a number without saying where it's from.

- **Labels.** Every place a metric is labeled says its source: "Spend · Meta Ads", "Revenue ·
  Shopify". The source's name and logo come from the connector's metadata.
- **The query API.** Request keys are sourced keys or blend keys. `meta.sources` lists each source
  the response read, with its key, name and the connections in reports that fed it.
  `meta.blends` describes each blend asked for (below). `group_by: "platform"` stays: on a sourced
  key it has one group; on a blend it gives the parts.
- **Reports and dashboards.** A module's metric picker lists metrics by source, then blends. A KPI
  tile's label names the source. A table's totals row adds rows of one source only: a campaigns
  table over several sources shows a subtotal per source, and a grand total only for a blend
  column.
- **Targets.** A target names a sourced key or a blend. The targets page and pacing say which.
- **Exports.** Column headers carry the source ("Spend (Meta Ads)"), or the blend's label with
  one column per part beside it.
- **MCP and the assistant.** `list_metrics` lists each metric with the sources the brand has for
  it, and the brand's blends with their parts. `query_metrics` takes sourced keys and blend keys.
  The assistant names the source of every number it states ("Meta Ads spend was…"), and calls a
  blend a blend, with its parts. Its number checker (ADR 0024) re-runs the same sourced or blend
  query.

### 4. Blends: the team's own, in the Fields area

The Fields page (ADR 0014) gains a **Blends** section beside custom dimensions and lead events.
A blend is the only way two sources' numbers become one.

- **What a blend is.** A named value the team builds from parts. Each part is a sourced input,
  such as `spend@meta-ads` or `custom.offline_leads@<connection>`. A blend is one of two kinds:
  - a **sum**: its parts added. Every part has the same unit (counts with counts, amounts with
    amounts).
  - a **ratio**: a sum of numerator parts over a sum of denominator parts, times a multiplier
    (100 for a percentage, 1000 per thousand). It's a ratio of sums over the period, never an
    average of daily or per-source ratios. Parts are inputs, never rates.
- **Key and label.** A blend's key is `blend.<key>`, with the same grammar as a custom dimension's.
  The team names it and gives it a direction (up, down or neutral), as targets and views choose
  theirs.
- **Who and when.** A blend records who made it and when, and who last changed it and when.
  Everywhere a blend appears, its label carries a blend mark, and its detail says who made it and
  when.
- **One definition for all dates, with a change log.** A blend applies its current definition to
  every date, last quarter's included. It isn't versioned by date. Each change is logged with who
  made it, when, and what changed (parts added or removed, kind, label), and the log is shown
  beside the blend wherever its detail is.
- **Always with its parts.** A blend's value always comes with each part's value. In the API each
  row carries `parts`, by blend key then part key. In reports a blend tile opens to its parts,
  and a chart of a blend can stack them. The breakdown by source is always one step away.
- **Currency.** Each part is converted to the brand's reporting currency per row, on the row's
  own day, from `wh.fx_rates`, before adding, as ADR 0009 converts today. A missing rate makes the
  whole blend null with `missing_fx_rate`, never a partly converted sum. Ratios are taken after
  conversion. Custom data parts have no currency (ADR 0015), so they only join count blends.
- **No data.** A part with no rows in a period is no data, and the response shows it as null among
  the parts. The blend adds the parts that have data, and is no data only when none does. A reader
  always sees which parts were empty.
- **Overlap.** Ad platforms credit themselves. A blend of more than one platform's self-credited
  values (`ad_conversions`, attributed `orders`) carries the `attribution_overlap` warning, as
  sums do today. It's now only possible inside a team's blend.
- **Breakdowns.** A blend splits by a dimension only where every part can. A part that can't
  answers null for it with `not_by_dimension` naming it, as ADR 0035 does for a platform.
- **An effort across platforms is a blend.** Linking campaigns from several platforms into one
  effort (ADR 0011) is the team's explicit choice, so it counts as a blend: the effort's metrics
  add its links' sources, and are always shown with their parts by source, with the blend mark.
  An effort whose links are all on one platform reads that one source.
- **Grouping is not blending.** A custom dimension can put Meta and TikTok campaigns in one
  "Paid social" group. A sourced metric grouped by it still reads one source. A team that wants
  the two together in that group builds a blend and groups the blend.
- **Workspace templates.** A blend can be a workspace template, copied into brands, as custom
  dimensions are (ADR 0014). A brand's copy is its own.
- **Who builds them.** Owners and admins, as with fields. The assistant can draft one (ADR 0037),
  and a person accepts it.
- **Deleting.** A blend a report, target or published report version reads can't be deleted, only
  archived. Archiving hides it from pickers and keeps what reads it working.

### 5. Ready-made blends, offered and never applied

Backcast ships blend templates in code. The first three are the ones that replace today's
Overview tiles:

- **Total ad spend:** `spend` on every ad platform the brand has.
- **Whole-store ROAS (MER):** Shopify revenue over total ad spend.
- **Cost per order:** total ad spend over Shopify orders.

More (ad clicks and CTR, cost per lead, cost per new customer, email across platforms) can follow
as templates later, each by its own change. Each template is offered with the parts the brand
has, when a brand is set up and during migration, and is off until the team accepts it:
**nothing is a blend until a person accepts it**. Accepting makes an ordinary blend owned by the brand, made by the person who
accepted, marked as from that template. Declining is recorded, so it isn't offered again unless
the brand gains a source the template reads.

## Migration

### Existing reports, dashboards, Overview tiles and targets

A one-off job runs per brand when the feature turns on, and its changes are recorded in each
report's history and each target's history as made by Backcast.

- **One source: rewritten.** Where a saved metric key read exactly one source for the brand (a
  brand with Meta as its only ad platform, `sessions` from GA4, `revenue` from Shopify), the key
  becomes that sourced key. The number doesn't change; it now says where it's from.
- **More than one source: offered as a ready-made blend.** Where a key read several sources (a
  brand with Google and Meta, and `spend` on its Overview), the job offers a ready-made blend
  whose parts are exactly the sources that fed the old total, with the old value beside it, so
  the team sees they match. Until someone decides, the module or tile shows the parts side by
  side, one per source, with a notice: "This was Google Ads and Meta Ads spend added together.
  Backcast doesn't add sources on its own. Accept the blend to keep the total." Accepting points
  the module at the blend; declining keeps the per-source view.
- **Cross-source rates.** `roas` and `cost_per_order` on a module or tile become the matching
  ready-made blend offer, even for a brand with one ad platform: Shopify and Meta are two sources.
  `cost_per_new_customer` and `cost_per_lead` have no template yet, so they're offered as a blend
  built from the same parts, which the team accepts or declines the same way.
- **Published report versions.** Readers only see published versions (ADR 0019). A rewrite to one
  source publishes a new version at once, since its numbers are the same. A blend offer shows the
  parts to readers until the team decides, then publishes on acceptance.
- **Overview and the Dashboard.** The starters build from the brand's sources: single-source
  tiles as now (revenue, orders and AOV from Shopify, sessions and leads from GA4, search clicks
  from Search Console), then the ad tiles per platform, and a card offering the ready-made
  blends. An existing Dashboard is migrated like any report.
- **Targets.** A target on a one-source key is rewritten. A target on a key that read several
  sources stays, unmeasured, with the reason `source_required`, until the team accepts the offered
  blend (the target then reads it) or picks one source. Its versions and values are kept. An
  effort's target reads its links: one source is rewritten to it, and several are the effort's
  own blend (Decision 4), shown with its parts.
- **Purchases and lead actions.** The brand's chosen actions (ADR 0016, 0032) are kept. They now
  define `orders@<platform>`, `revenue@<platform>` and `ad_leads@<platform>` per platform. The
  Conversions page stops warning about overlap and says the same where a team blends them.
- **Custom metrics.** A `custom.<key>` fed by one connection is rewritten to that connection. One
  fed by several is offered a blend of them, with the same notice.

### `/v1`

`/v1/query` is served and documented, but it isn't published: the releases are still 0.x, and
ADR 0028 (2026-12-11) treated it the same way. So the change is allowed, and every key requires a
source:

- New: sourced keys, `blend.` keys, `meta.sources`, `meta.blends`, `parts` on each row, the
  `connection` breakdown, the `source_required` warning and target reason.
- Changed: a bare catalog key is refused with a `source_required` error naming the sourced keys
  the brand has for it. `revenue_scope` is accepted and ignored for one release, then removed.
- Removed: `custom_metric_mixed_sources`, which a sourced custom key can't raise.
  `attribution_overlap` stays, for blends.

The MCP tools' schemas change the same way (ADR 0021).

### Build order

A stack of dependent PRs, each with its own tests, behind a flag `sourced_metrics`, off by default,
until the last:

1. **Sources on bindings.** Every binding names its provider; generic connectors' bindings name the
   connection. The semantic layer resolves sourced keys and lists a metric's sources. Binding test
   for unnamed providers; semantic tests per source; tenant isolation tests for the new path.
2. **Blends in the database.** A migration for `blends`, their changes, and blend offers, with
   `workspace_id` and RLS, up and down tests, tenant isolation tests. Zod schemas in `packages/core`.
3. **Blends in the semantic layer and the API.** Sum and ratio blends, parts, currency, no data,
   overlap. `meta.sources`, `meta.blends`, `parts`, the `connection` breakdown, the new warning.
   OpenAPI and SDKs regenerated.
4. **Blends on the Fields page.** Build, edit, history, archive, templates. Phone and desktop
   screenshots, accessibility checks.
5. **Ready-made blends and offers.** Total ad spend, whole-store ROAS (MER) and cost per order,
   offered at brand setup and in migration, and the accept and decline flow.
6. **Reports, Overview and starters.** Sourced labels, per-source tiles, per-source subtotals,
   blend parts in tiles and charts, exports.
7. **Targets.** Sourced and blend targets in `packages/goals`, the `source_required` reason.
8. **MCP and the assistant.** Sources and blends in `list_metrics`, `query_metrics`, the system
   prompt and the number checker.
9. **The migration job and the switch.** Rewrites and offers per brand, then the flag on, bare
   keys refused. Docs in `apps/docs` for each user-facing step, and a changelog note for API key
   holders.

ADR 0026's HubSpot emails build after step 1, so HubSpot's rows never land in a bare email
metric.

## Consequences

- Every number says where it came from, and the only totals across platforms are ones a team
  built, named, and can open into parts. Nothing is a black box.
- New connectors (Pinterest, Microsoft Ads, Amazon Ads) add a source, not a silent change to every
  brand's spend.
- The catalog's shape doesn't change: each metric is still defined once. Bindings gain a provider
  each, and the semantic layer gains sourced keys and blends.
- Some metrics stop being one click away. A brand with three ad platforms has no "Spend" until the
  team accepts a blend. The Overview's offer card is what keeps that from feeling like a loss.
- Several warnings mostly go away: `attribution_overlap` only fires inside blends,
  `custom_metric_mixed_sources` goes, and ADR 0026 no longer needs `partial_sources`.
- `revenue_scope` goes: the source already says whole store or a platform.
- Changing the catalog and its bindings is a shared contract change. The maintainer accepted
  this ADR on 2026-12-14, so the stack can be built.
- Saved API calls with bare keys break when the flag turns on. Key holders need notice in the
  changelog and the API docs.
- Proposed ADR 0038 needs to follow this: its default `mmm_channel` field and its "Other" fold
  combine sources on Backcast's own initiative. It would offer them for acceptance instead, or
  model per source.

## Settled at acceptance

The maintainer accepted this ADR on December 14, 2026, and settled its open questions. The
answers are written into the Decision and Migration above:

1. `/v1` isn't published (the releases are 0.x), so every key can require a source.
2. For Sheets, CSV and the HTTP request connector, the source is the connection. This amends
   ADR 0015.
3. Several stores or accounts of one platform for one brand are one source, the provider, and
   every reader can always break it down by connection. Currency converts per row and day.
4. Linking campaigns from several platforms into one effort is an explicit choice and counts as a
   blend, shown with its parts by source.
5. Every key names its source, with no bare aliases, even for single-source metrics.
6. A blend applies its current definition to all dates, with a visible change log. No date
   versioning.
7. The first ready-made blends are total ad spend, whole-store ROAS (MER) and cost per order.
   They're offered at brand setup and during migration, and are off until the team accepts them.

## Amended at build

Steps 1 to 4 of the stack shipped as #363, #365, #366, #367, #368 and #369. These readings and
gaps came up while building them:

1. **How a binding names its source.** Bindings don't all carry a `providers` list, because setting
   one narrows what the binding reads and changes how paired rates and re-cuts behave. A binding
   without one takes its sources from the providers whose warehouse mappings write its table, and
   a test fails if a binding resolves to no source. Columns only some platforms fill (video,
   view-through and similar) list their sources in `REPORTED_BY` in `bindings.ts`, so a key such
   as `thruplays@google-ads` is refused with the sources the metric does have. A connector that
   starts filling such a column must be added there.
2. **Generic sources.** Any provider that writes `wh.custom_daily` is treated as generic, so its
   source is the connection, as settled answer 2 says. A future HTTP request connector is covered
   without a change.
3. **Workspace templates.** A blend with no brand (`brand_id` null) is a workspace template, which
   a brand copies. Migration 0079 holds blends, their change log and offers.
4. **No people in query answers.** The API, the MCP server and the assistant never name a person,
   so `meta.blends` carries when a blend was made and changed but not by whom, and the change log
   isn't in query answers. Both show on the Fields page.
5. **The `connection` breakdown** applies to sourced keys only. It isn't a built-in dimension yet,
   so it doesn't reach the report picker, and a brand's custom dimension named `connection` can't
   be used with sourced keys until the name is reserved.
6. **`source_required` warns first.** While the flag is on, a bare key still answers with a
   `source_required` warning listing the brand's sourced keys for it. Step 9 makes it a refusal.
7. **Nulls in a blend.** A part with no rows is null among the parts and the blend adds the rest.
   A part with no exchange rate makes the whole blend null. A part that can't split by the
   query's dimension or period makes the blend null there, with a warning naming the blend and the
   part. `attribution_overlap` is decided from the blend's definition: it's raised when one sum
   adds more than one platform's own claims, whether or not the parts have data.
8. **Archive before delete.** The Fields page offers Archive and Restore but not Delete until steps
   6 and 7 can tell whether a report or target reads a blend. Archived blends still answer
   queries.
9. **No live value in the editor.** A blend's value comes only from the semantic layer for a
   stored blend, so it shows on the blend's card once saved, never worked out in the browser.
10. **Templates from the Fields page.** A brand can save a blend as a template and start from one,
    but templates can't yet be edited, archived or removed, since there's no workspace-level
    Fields page to hold them.

Step 5 (ready-made blends and offers) settled these:

11. **Built only from the sources a brand has.** The templates live in code
    (`packages/semantic/src/blend-templates.ts`). Each reads the brand's sourced keys from its
    connections in reports: total ad spend is `spend` on every source the catalog binds it on,
    whole-store ROAS (MER) is `revenue@shopify` over that sum, and cost per order is that sum over
    `orders@shopify`. A template is offered only when it would read more than one source, so total
    ad spend waits for a second ad platform, while MER and cost per order are offered with one
    (Shopify and Meta are two sources). Template keys (`total-ad-spend`, `mer`,
    `cost-per-order`) follow the template key grammar of migration 0079; the blends they offer
    are `blend.total_ad_spend`, `blend.mer` and `blend.cost_per_order`.
12. **When offers are made.** A new brand has no sources, so "at brand setup" means as its sources
    are set up: each time a connection is saved (`lib/connect.ts`) or put back in reports, in the
    same transaction, with `origin: "setup"`. Offers are never made on a page view. Re-offers follow
    `offerBlend`'s rules (an open offer takes the current parts, a declined one reopens only when
    the brand gains a source it reads, an accepted one stays). A template isn't offered over a
    blend of the brand's with the same key, archived ones included. Taking a source out of
    reports doesn't withdraw or shrink an open offer; accepting it then keeps that part, which
    reads as no data.
13. **Migration offers are step 9's.** `offerReadyMadeBlends` takes `origin: "migration"`, but the
    migration job, and the offers it builds from an old multi-source key with the old value
    beside it (including cost per lead and cost per new customer, which have no template), run in
    step 9, as the build order lists them. The demo load makes no offers.
14. **An offer's value.** An offer shows each part's own value over the Fields page's 30 days, not
    the blend's: only a stored blend has a value (item 9).
15. **Operate-as sessions.** A session started with `write` (ADR 0030) may add, edit and archive a
    brand's blends and accept or decline its offers, as it may change fields. Saving a blend as a
    workspace template and copying one into a brand stay refused, as copying fields across brands
    is.

Step 6 (reports, the Overview and the starters) settled these:

16. **One query per module.** A report module takes sourced keys and blend keys beside each other,
    but never with bare keys: one query reads a module's metrics, and the query API takes every key
    with its source or none so. The report definition refuses a module that mixes them.
17. **Labels.** A sourced key is labeled "Spend · Meta Ads"; a blend by its own label, with the blend
    mark (a **Blend** badge on its tile); a sheet's column by its header and the sheet's name. The
    names come from each module's own answers (`meta.blends`, `meta.custom_metrics`), so a report
    never reads blends apart from the semantic layer. A CSV writes "Spend (Meta Ads)" and
    "Total ad spend (blend)", with a column per part after each blend's.
18. **Parts one step away.** Under a blend's tile, and under a chart or table that shows a blend, a
    **Parts of …** disclosure lists each part's value, row by row, a table's total last. A chart
    doesn't stack a blend's parts: the ADR allows it, and the disclosure is already the one step.
19. **Per-source subtotals.** With sourced keys every column reads one source, so a table's totals
    row is a subtotal per source, and a total across sources shows only in a blend's column. A
    table isn't cut into per-source sections.
20. **Bare keys stay in the picker until the switch.** While the flag is on, bare keys still answer
    (item 6), so the builder lists them, after every source, the sheets and the blends, under
    "Every source added together (until the switch)". Reports made before the flag stay editable.
    Step 9 removes the group when it refuses bare keys.
21. **Deleting.** `deleteBlend` refuses a blend that a report's draft, or any version of it saved or
    published, reads, and names those reports. Step 7 adds targets to the check.
22. **Starters from the brand's sources.** A starter is written with catalog metrics, and each
    becomes what its bare key read for the brand (`bareKeyReads`, whole store, every part of a
    rate): one source is rewritten to that source; several, each a source the metric has, become a
    key each; a total no one source answers (whole-store ROAS, cost per order, cost per lead, cost
    per new customer) is left out, as the brand is offered it as a blend. A metric the brand has no
    source for keeps its "No source yet" tile only where one source alone could answer it (revenue
    from Shopify, leads from GA4); one several platforms answer (spend) waits for the brand's own
    sources. A module left with nothing is dropped.
23. **A module per source.** Key numbers and tables (other than by platform) keep their one-source
    metrics together and move a metric with several sources into a module per source, titled with
    its name ("Google Ads", "Top campaigns · Google Ads", ids `<module>-<source>`): the per-source
    tiles, and a campaigns table per source, whose totals row is that source's subtotal. A chart
    over time, and anything by platform, keeps every key in one module (more modules only when they
    don't fit). Shares of a total across sources (the Dashboard's spend donut) are bars, a bar per
    source, until the team accepts a blend.
24. **An accepted ready-made blend stands for the total it replaces.** Each template names the
    metric it stands for (`standsFor`: `spend`, whole-store `roas`, `cost_per_order`), and a starter
    reads the brand's blend in that metric's place once the team has accepted it. Total ad spend
    on the Dashboard's donut by platform draws its parts.
25. **An unedited Dashboard follows the brand.** With the flag on, opening a Dashboard nobody edited
    (its draft and published version are each a starter, as written or for the sources and blends
    its own keys name) resets it to the starter for the brand's sources and blends now, published
    and saved by the person who opened it, as the first save is. So a source gained or a blend
    accepted shows on the Overview, and a Dashboard made before the flag becomes sourced. An edited
    Dashboard stays the team's: step 9 migrates it, and until then the builder adds a blend to it.
26. **The Overview's offer card.** Above the Dashboard, the open ready-made blend offers, each part
    with its value over the Dashboard's days, with the Fields page's Accept and Decline. Accepting
    one puts it on an unedited Dashboard (item 25).

Step 7 (targets) settled these:

27. **A target names its source or a blend.** `targets.metric_key` holds a sourced key, a sheet's
    or file's column on its connection, or a `blend.` key; migration 0083 widens its check, and
    its down drops the targets the old check can't hold. With the flag on, a new target picks from
    what the report builder offers without the bare keys, so it always names its source or a blend;
    a blend must be the brand's own and not archived. A target on a source or a blend takes no
    revenue scope, since the source says whose revenue it is; a basis stays, for Shopify.
28. **A bare target until the switch.** With the flag on, a target still on a bare key that reads
    more than one source for the brand (`brandBareKeyReads`: what the bare key reads over the
    brand's sources in reports, under the target's revenue scope, or a custom metric's sheets and
    files) is unmeasured with `source_required`, naming the sources it added. It keeps its values
    and history. One that reads a single source is measured as before: its number is the same, and
    rewriting its key to that source is the migration's (step 9). Until then a sourced tile shows
    only targets set on its own key.
29. **Matching is by key.** Keys are lowercase by their grammar, so `queryTargets` and a tile's
    target match a sourced or blend key exactly: a tile on `spend@meta-ads` gets the targets set
    on `spend@meta-ads`, never those on bare `spend` or on another source. Who may read which
    targets (ADR 0011, 0012) is unchanged for every reader, the API and MCP included.
30. **A blend target with its parts.** A blend's target is measured on the blend and paced when the
    blend is a sum of parts that each add up over days, never when it's a ratio. Its progress
    lists each part's value over the same days on the engagement page, the report's targets module
    and the monthly report. A part with no source is an empty part, not a reason the target has no
    source. MCP's `target_pacing` gains the `source_required` reason with its `sources`; parts in
    MCP answers are step 8's.
31. **Efforts aren't measured yet.** Targets on efforts, and engagement targets that read only the
    engagement's efforts, stay unmeasured (`efforts`), as before: the semantic layer doesn't read
    effort links yet. So an effort whose links span platforms has no blend to read; it may still be
    given a target on one source or a blend. Reading an effort's links, and settled answer 4's
    effort blend, wait for that change and for the migration. _Closed by items 60 to 65: efforts
    are measured._
32. **Accepting points the waiting targets.** Accepting a ready-made offer points the brand's
    targets on the metric its template stands for (item 24) at the new blend, while that bare key
    reads more than one of the brand's sources: engagement targets that read the whole brand, on
    the whole store and net sales, as the template reads them. Targets on attributed or gross
    revenue, or on an engagement's efforts, measure something else and stay, as does one whose
    engagement already has a target on the blend for the same period. Each keeps its rule, period,
    visibility, values and history, and drops its revenue scope. Targets have no change log of
    their own yet, so the move is recorded only by the offer's acceptance (who and when); step 9's
    "recorded in each target's history as made by Backcast" needs one.
33. **Deleting a blend.** `deleteBlend` refuses a blend that a target reads, on an engagement or
    an effort, archived ones included, as well as one a report reads (item 21), naming them. The
    Fields page offers **Delete blend**, confirmed inline, only while nothing reads it, and
    otherwise says what does. An operate-as session can't delete one, as it deletes nothing
    (ADR 0030).

Step 8 (MCP and the assistant) settled these:

34. **`list_metrics` lists sources and blends, for a brand.** Sources are a brand's, so only a call
    with `brand_id` gets them; without one, the catalog is listed as before. Each catalog metric
    gains `sources`: the sources the brand has for it in reports (`brandSourcedKeys`), so a key is
    `<metric>@<source>`. A metric no one source answers (cost per lead) lists none, and the brand's
    blends are how to read it. The answer also lists the brand's `sources` as `meta.sources` names
    them (a sheet or file by its connection, item 2) and its blends that aren't archived, as the
    pickers list them, each with its definition and its parts named as reports name them
    ("Spend · Meta Ads"). Archived blends still answer `query_metrics`. As in item 4, no person is
    named. Every new field is optional, so the change is additive (ADR 0021), and with the flag off
    the tool answers as before.
35. **`query_metrics` is unchanged.** It takes `QueryRequest` itself, which has taken sourced and
    blend keys since step 3, with `parts`, `meta.sources` and `meta.blends` in the answer. Only its
    description changes, while the flag is on.
36. **`target_pacing` names what a target reads.** While the flag is on, each target gains a `label`
    ("Spend · Meta Ads", or the blend's label), a blend's target its `blend` (archived ones too,
    since the target still reads it) with the parts, and once measured, each part's value over the
    same days in `pacing.parts`. A `source_required` target gains `pacing.message`, the words the
    engagement page uses, naming the sources and what the team can do.
37. **The words follow the flag.** The MCP server is built per request, so while the flag is on
    its instructions and the descriptions of `list_metrics`, `query_metrics` and `target_pacing`
    gain what sources mean: name the source of every number, never add sources together, and call
    a blend the team's, by its label, with its parts and their sources. The assistant's read tools
    take the same descriptions.
38. **The assistant's rules on sources.** While the flag is on, the system prompt gains a Sources
    section: ask for sourced or blend keys, never a bare one; name the source of every number;
    never add numbers from different sources, or divide one source's metric by another's, with
    `compute` or otherwise, and give them side by side instead; state a blend's number as the
    team's blend, by its label, with each part's source and value; explain `source_required` from
    its message. `PROMPT_VERSION` is `2026-12-3`; with the flag off the prompt is as before.
39. **The number check re-runs a blend as it was asked.** The checker re-runs each `query_metrics`
    call with the same input, so a blend's re-run reads the blend and its parts again, with
    `parts` and `meta.blends` in the fresh result. A blend edited mid-answer changes the result,
    so the answer is marked out of date, as for any restated data.
40. **The check enforces the rule, not only the prompt.** Each value in the results is tagged with
    what it reads: a row's value or part under a sourced or blend key, a target's values by its
    `metric`, a blend part's `value` by its `key`; a blend reads its parts. Two flags join the
    untraced one, each with a `reason`: `adds_sources`, for a number that traces only to a
    `compute` result made by adding values with no source in common, or by dividing different
    metrics of different sources (and anything computed from such a result); and `blend_unnamed`,
    for a number that traces only to a blend's own value (or a computation over one blend's
    values), in an answer that doesn't contain the word "blend", the blend's label and every part's
    source, by the name `meta.sources` gives it or its key. Comparing one metric across sources (a
    ratio or difference of Meta's and Google's spend) isn't flagged, nor is a value that could also
    be an untagged number. The test is over the whole answer, not the sentence a number is in, and
    a blend named once covers all its numbers. As ADR 0024 says, flags are shown, not enforced.
41. **Flags carry their reason.** The reason is saved in `ai_messages.checked` with the flag (no
    migration: older flags have none and read as untraced). The chat says how many of each kind
    under the answer, and a screen reader hears "(combines sources)" or "(a blend, not named as
    one)" after the number, instead of "(not checked)".

Step 9 (the migration job and the switch) settled these:

42. **What records a change as Backcast's.** Migration 0084: a report's history entry can be
    Backcast's (`report_versions.by_backcast`, with no member); targets gain a change log
    (`target_changes`), each entry a member's or Backcast's, which closes item 32's gap, as
    accepting a blend now logs each target it moves as the accepting member's; a migration offer
    keeps the old metric it stands in for (`replaces`, the metric and its revenue scope) and that
    metric's value as Backcast used to add it up (`previous`); and `source_migrations` records each
    brand the job has finished. The job lists workspaces as the system, then works in each one as
    the app role under RLS, so 0079's grant of `blend_offers` to the system role goes unused.
43. **When and where the job runs.** "When the feature turns on" is read as each start of the web
    app with the flag on (`instrumentation.ts`), in the background: the worker can't build the
    starters a Dashboard is reset to, which live in the web app. One transaction per brand, under
    a transaction-level advisory lock, so web processes starting together move a brand once; a
    brand that fails is logged and tried again on the next start. Archived brands wait until
    they're back and the app starts again. Running it again changes nothing: a moved report has no
    bare key left.
44. **In place, side by side.** A saved module's bare key becomes its keys where it was, never a
    module per source as a starter's does (item 23): one source in place, several side by side in
    the same module (`sourceModule` with `together`), as many modules as they take when they don't
    fit (a scorecard of spend on two platforms becomes two). The module's revenue scope goes, the
    key read under it; a metric no source of the brand's answers is taken out, and a module left
    with nothing goes. A cross-source rate (whole-store ROAS, cost per order, cost per lead, cost
    per new customer) shows its blend's parts in its place, less any the module already reads.
45. **The notice is in the definition.** Each module notes the blend offered for each metric it
    replaced (`offered_blends`: the blend, the old metric, the parts shown for it and the module it
    was in). Accepting an offer (on the Fields page or the Overview) puts the blend where the first
    of those parts was, once per original module, and drops parts no other open offer or metric of
    the module still shows; declining drops the note and keeps the parts. Both rewrite every report
    of the brand that names it, as the deciding member: the published version at once (readers see
    the parts until the team decides, then the blend), the draft apart from it, so no one's
    unpublished work is published by it.
46. **What's offered.** A template's blend where one stands for the metric (spend, whole-store
    ROAS, cost per order); otherwise a blend built from the same parts, keyed by the metric
    (`cost_per_lead`, `clicks`, `revenue_attributed` for attributed revenue, `custom_<key>` for a
    sheet's column), labeled by the catalog ("Revenue, platforms' own" for attributed revenue).
    None is offered where a blend couldn't give the old number: a paired rate (ADR 0023), a
    measure that doesn't add up (reach, users), or one `checkBlend` refuses. Then the parts stay
    side by side with no notice. A brand's own blend of the same key stands in when its definition
    is the same, and is left alone when it isn't; an already accepted ready-made blend stands for
    its total (item 24); a declined offer stays declined (`offerBlend`). The old value beside an
    offer is the bare key's value over the last 30 complete days (the Fields page's), read when
    the job ran, so it stays as it was then.
47. **The Dashboard.** One nobody edited (item 25's test) is reset to the starter for the brand's
    sources and blends, as Backcast, rather than waiting for the Overview's next visit, so a share
    link of it moves too.
48. **Targets.** In the same run and the same plan as the reports. A target on the whole brand
    reads what its bare key read under its revenue scope: one source is rewritten to it through
    `pointTargetsAt`, logged as Backcast's (`source`); several stay, unmeasured with
    `source_required`, logged as `waiting` with the offer made for them, cost per lead and cost per
    new customer included (item 46). A blend stands in for a target only on net sales, as the
    templates read them. A target whose engagement already has one on the new key for its period
    stays as it was (item 32's rule). A note already a target's latest isn't written again, so a
    second run adds nothing.
49. **Accepting any offer.** Accepting points the waiting targets at the blend for any offer the
    migration made, by what it `replaces` (the metric and its revenue scope), not only a
    template's `standsFor`.
50. **Effort targets: rewritten, not measured.** A target on an effort, or on an engagement's
    efforts, reads the efforts' links (`linkProviders`): links all on one platform are rewritten to
    it; links on several are the effort's own blend (settled answer 4), logged as `effort`, and the
    target keeps its bare key, which for an effort means "this effort's campaigns, by source". They
    stay unmeasured (`efforts`) as before ADR 0042 (item 31): reading effort links in the semantic
    layer is its own change, not this migration's, so the effort's blend has no parts to show yet.
    _Closed by items 60 to 65: the bare key is read as the effort's own._
51. **The notice and the old value.** A module with `offered_blends` shows the Migration
    section's notice under its numbers, for every reader, published versions included: "This was
    Google Ads and Meta Ads spend added together. Backcast doesn't add sources on its own. Accept
    the blend on the Fields page to keep the total." It names the Fields page rather than putting
    Accept and Decline on the module, so a report has no actions only owners and admins may take,
    and a share link's reader sees the same words. A rate's notice says it divided one source by
    another. The offer's card on the Fields page and the Overview gives the old value with its days
    ("Before metrics by source, Backcast showed spend as $43,967 for Nov 1 – 30, 2026, made from
    these parts"). History calls Backcast's entries "Metrics by source: …" and "by Backcast", and a
    target's History lists its change log after its values.
52. **The switch removes the flag.** `BACKCAST_SOURCED_METRICS` goes, with every branch that read it:
    there's no setting that brings back totals Backcast made. The move to sources runs as each web
    process starts (item 43), on every install that has `DATABASE_SYSTEM_URL`.
53. **Where a bare key is refused.** `runQuery` refuses one, so `/v1/query`, MCP's `query_metrics`,
    the assistant, reports, share links and targets all refuse it alike: a `400` with the code
    `source_required` (new in `API_ERROR_CODES`) and `sources`, by each bare key asked for, the
    sourced keys the brand has for it (none for a metric only a blend answers). An unknown bare key
    is still `invalid_request`. The semantic layer still reads a bare key internally (`queryMetrics`),
    only for an offer's old value (item 46). `revenue_scope` is accepted and ignored for this
    release, as the Migration section says; `custom_metric_mixed_sources` can't be raised through
    the API any more, and its schema entry stays for this release beside `revenue_scope`'s.
54. **What else read bare keys.** The monthly report's headline numbers and the Overview's old share
    link (`brand_overview`) read the Overview's tile list as bare keys, which steps 6 to 8 didn't
    reach: they now read each tile as the starters do (`brandTiles`: one source, a key per source,
    or the accepted blend that stands for it), and a share link's saved tile is the first key of
    it. A target still on a bare key that reads one source (one the move couldn't rewrite, as its
    engagement already had a target on that source and period) is measured on that source; one that
    reads none is unmeasured (`no_source`).
55. **Comparisons line up.** Answering sourced keys merged their rows by days, so a month-shifted
    comparison whose days repeat (March 29 to 31 all fall back on February 28) lost rows and no
    longer lined up with the main rows, as bare keys always had. Each period is now its own slot.
56. **The words.** MCP's instructions and the tools' descriptions, and the assistant's prompt, say
    what sources mean without "while metrics by source are on", and drop "never a bare key", since
    one is refused (`PROMPT_VERSION` `2026-12-4`). `list_metrics` without `brand_id` adds a `note`:
    every key names its source, and sources are a brand's. `metrics[].sources`, each target's
    `label` and the Sources rules are always there.
57. **Gaps found at the switch, closed before it.** A funnel chart showed each step as a share of
    the step before, so steps from two sources (Google Ads clicks, then Shopify orders) divided one
    source by another in the browser. Saved report templates and older history entries could still
    hold bare keys, which would be refused when a template was used or a version restored. Both are
    closed on main ahead of the switch: items 58 and 59.

Closing the gaps the switch found (item 57), before it:

58. **A funnel divides only within a source.** A funnel step's share of the step before is a
    ratio, so between steps of two sources (Google Ads clicks, then Shopify orders) it divided one
    source by another in the browser. Now a share shows only between two steps of the same source
    (`stepsCrossSources`: a sourced key's source, a sheet's or file's connection; a blend is never
    divided by anything, as it never was). Between two sources the funnel shows both steps, each
    labeled with its source, and says "No share between sources (Google Ads, then Shopify)"
    instead of a percentage; the builder names each such pair under the metrics and points at a
    ratio blend on the Fields page for a rate across them. This was chosen over refusing a funnel
    whose steps cross sources: each step is one source's number, and showing sources side by side is
    what the ADR does everywhere (the migration's parts, item 40's comparisons); only the division
    combined them, and only a team's ratio blend may. Refusing would also break funnels already
    saved. The bars still compare each step with the widest of its unit, a comparison and not a
    value. With bare keys refused (item 53), every step names its source or is a blend.
59. **Bare keys brought back are moved on use.** Workspace templates (saved or a host's) and older
    history entries can still name bare keys. Using one moves the report at once by the job's own
    rewrite and offers (`moveReportToSources`), recorded as Backcast's after the member's change: a
    report made from such a template, a version restored, a host template's new version taken.
    Only the draft moves (`rewriteReport`'s `draftOnly`): those changes touch only the draft, so
    the published version readers see changes when someone publishes, unlike the job's (item 45).
    **Add tab** adds a page template, and the builder previews a host's new version, as each would
    read for the brand (`sourcedDefinitions`); that's a page view, so it makes no offer (item 12),
    and notes only one already open, and what the member then saves is their own change. Stored
    templates aren't migrated: a template is the workspace's and serves every brand, while what a
    bare key reads is each brand's, so no one rewrite fits them all. A template saved after the move
    names the sources of the brand it was saved from; another brand without those sources reads
    them as no data with `unbound_metric`, as for any sourced key.

Measuring efforts (items 31 and 50's gap), first the semantic layer:

60. **An internal effort scope.** `queryEffortMetrics` reads metrics for one or more efforts: only
    the rows of their linked campaigns, sends and flows, on their connections in reports. It's
    internal to the semantic layer, for targets: `QueryRequest`, `/v1`, the OpenAPI spec and MCP's
    tools have no effort filter, which can come later as an additive change. Underneath it is
    `MetricQuery.effort`, the links themselves, which cuts each binding to them; an effort's id
    that isn't the brand's, in this workspace, is `not_found`.
61. **What an effort can be measured on.** A source of a metric where every binding it reads there
    is per campaign, send or flow (`effortSources`): spend, impressions, clicks, a platform's own
    conversions, leads and revenue (so `revenue` and `orders` for an effort are the platforms'
    claims, never Shopify's), video counts and search share, and Klaviyo's sends and flows. Not
    a store's sales or customers, a site's sessions or leads, Search Console, organic social,
    the CRM, custom data, or reach and frequency (stored per campaign, but never added across
    campaigns or days). Asked for anyway, it answers null with `not_by_dimension` naming the
    dimension `effort`, not a store-wide number.
62. **One platform reads that source; several are the effort's blend.** A sourced key reads its
    source cut to the links, and null (`unbound_metric`) where the effort has no link on it. A
    bare key on an effort means "this effort's campaigns, by source" (item 50): a part per
    platform its links are on that the metric can be read from, under `parts` as a blend's are.
    With one, the value is that part. With several, it's the effort's blend: a sum adds the
    parts, a rate divides its inputs' sums (ROAS is the platforms' revenue over their spend, never
    an average of their ROAS), with the blend rules of Decision 4: a missing rate or a part that
    can't split nulls the blend, and `attribution_overlap` warns where it adds more than one
    platform's claims. A paired rate (cost per video view) across platforms is refused, as no
    blend could give it (item 46); on one platform it reads that source. A team's blend asked
    for an effort reads its parts cut to the links.
63. **A day reported is 0.** The effort's cut picks the rows a measure counts, not the days a
    platform reported, so a day the platform reported without the effort's campaigns is 0, as a
    filtered day is (ADR 0009). Only an effort with no link on a source has no data there.

Then targets:

64. **Targets on efforts are measured.** A target on an effort reads its links; an engagement's
    target that reads only its efforts reads the links of its active efforts (`listEfforts`, at
    most 2,000). Both go through the effort scope (item 60), never `runQuery`, so the query API is
    unchanged. A bare key on efforts is their own (item 62) with the flag on or off, never
    `source_required`; its progress lists each platform's part, and with more than one it carries
    the **Blend** badge. A sourced key reads that source cut to the links, a team's blend its parts
    cut to them. Two reasons are new in the app: `not_by_effort`, for a metric no campaign, send or
    flow owns, said in words ("Efforts count only what their own campaigns, sends and flows
    report…"), and `no_links`, for a metric none of the efforts' links is on. `efforts` is no
    longer given. MCP's `target_pacing` keeps its shape: `not_by_effort` answers `unanswerable` and
    `no_links` answers `no_source`, the efforts' parts go in `pacing.parts`, and an effort's target
    is judged over the effort's dates. The enum and description of `efforts` stay as they are, unused,
    until a public effort filter changes the tool (item 60).
65. **What a new target on efforts may pick.** In the form, **Counts** comes first, and choosing
    the efforts swaps the metric list (`effortMetricChoices`) and says why some metrics aren't
    there. With the flag on: each metric on each of the brand's sources it can be read from for an
    effort (item 61), then the bare keys, "Across the efforts' platforms, with each one's part",
    where the brand has more than one such source, never a paired rate. With it off: the catalog's
    metrics an effort can be read on. No team blends, since a blend is the brand's and reads
    campaigns the efforts don't own; one already set on efforts is still measured (item 62).
    `effortKeyAllowed` checks the key on the server. The list is the brand's sources, not only the
    platforms the efforts are on today: an engagement gains efforts after its targets are set, and
    a source none of its links is on reads `no_links` until one is.

The switch, brought up to date with main (lookup tables, effort targets, custom metrics, source
fields and calculated blends, all built while the flag was still there), settled these:

66. **No flag left to read.** `sourcedMetricsEnabled` and `SOURCED_METRICS_SETTING` leave
    `@backcast/core`; `flags.ts` stays for ADR 0043's and ADR 0044's flags. Every branch that read
    the flag after items 52 to 57 were written takes its sourced side: the Fields page's Blends
    section, its custom metrics (now behind `BACKCAST_CUSTOM_METRICS` alone, ADR 0044 B7 and B33),
    picked metrics (behind `BACKCAST_SOURCE_FIELDS` alone, ADR 0044 items 33 and 64), the builder's
    options (`reportMetricOptions`, `loadCustomMetrics`), MCP's and the assistant's words
    (`toolWords(tool)`, `instructions()`), and targets (`targetKeyAllowed`, `effortKeyAllowed`,
    `effortMetricChoices`). `runQuery` loses its `sourcedMetrics` option. Tests that only covered
    the flag being off went; the ones that read both ways now read the one.
67. **A picked field without its source is named first.** `runQuery` checks picked metric keys
    before refusing bare keys, so `field.quote_value` alone still says to ask for it with its
    source, as ADR 0044 item 33 settled, rather than `source_required`. A custom metric's key
    always names its source, so it's never a bare key.
68. **Efforts keep their bare keys.** A bare key on an effort, or on an engagement that reads only
    its efforts, is the efforts' own (items 62 and 64) and is read through `queryEffortMetrics`,
    never `runQuery`, so the refusal never reaches it. The same bare key on the whole engagement
    reads the brand, so with several sources it's unmeasured (`source_required`, item 54). The
    effort form's list is item 65's "flag on" list, the only one now. Tested in
    `apps/web/test/effort-targets.test.ts`.
69. **The builder's bare group goes.** "Every source added together (until the switch)"
    (`BARE_GROUP`) is gone from the report builder, the custom metric builder and the target form:
    nothing a person picks can add sources together. `custom_metric_mixed_sources` and
    `source_required` leave the warnings table in the docs; `source_required` is an error now
    (item 53).
70. **Microsoft Advertising is a source** (#329). It's added to the bindings it fills, as Decision 2
    and settled answer 1 say, each read on its own: `AD_PROVIDERS`, the ad group, keyword and
    search term re-cuts, `REPORTED_BY` for all conversions, Google's own-conversions input for
    `ad_conversions` (its goals counted in conversions), the conversion action lists
    (`CONVERSION_PROVIDERS`, `PURCHASE_ACTION_PROVIDERS`, disjoint actions) and `SELF_CREDITED`,
    so a custom metric adding its conversions to another platform's carries the overlap warning.
    `spend@microsoft-ads` never joins another platform's spend: only a team's custom metric adds
    them. The Channel field template puts its search, shopping and audience campaigns with
    Google's.
71. **Amazon Ads is a source** (#332). It's added to the bindings it fills, each read on its own:
    `AD_PROVIDERS`, the ad group, keyword and search term re-cuts, its 7-day purchases and sales
    (on its campaign rows) in `ad_conversions` and `ad_conversion_value` as Google's own
    conversions are, `SELF_CREDITED`, and the conversion action lists. Its sales are on Amazon,
    never Shopify's; only a team's custom metric adds them to anything. The Channel field
    template gives it a value of its own, Retail media.
72. **Pinterest Ads is a source** (#328). It's added to the bindings it fills, each read on its own:
    `AD_PROVIDERS`, the ad group and ad re-cuts (facts and actions), `REPORTED_BY` for
    engagements, `link_clicks` (its outbound clicks), its checkouts in `ad_conversions` and its
    leads in `ad_leads` (both `SELF_CREDITED`, so a custom metric adding them to another
    platform's carries the overlap warning), and `CONVERSION_PROVIDERS` and
    `PURCHASE_ACTION_PROVIDERS`. The Channel field template counts it as paid social.
73. **Snapchat Ads is a source** (#334). It's added to the bindings it fills, each read on its own:
    `AD_PROVIDERS`, the ad group (its ad squads) and ad re-cuts (facts and actions), `REPORTED_BY`
    for two-second video views (Snap's own video view), its purchases in `ad_conversions` and
    `ad_conversion_value` (`SELF_CREDITED`, so a custom metric adding them to another platform's
    carries the overlap warning), and `CONVERSION_PROVIDERS` and `PURCHASE_ACTION_PROVIDERS`.
    Swipe ups are its clicks; it has no lead or link click of its own, so neither binding lists
    it. The Channel field template counts it as paid social.
74. **Reddit Ads is a source** (#335). It's added to the bindings it fills, each read on its own:
    `AD_PROVIDERS`, the ad group and ad re-cuts (facts and actions), its purchases in
    `ad_conversions` and `ad_conversion_value` (`SELF_CREDITED`, so a custom metric adding them to
    another platform's carries the overlap warning), and `CONVERSION_PROVIDERS` and
    `PURCHASE_ACTION_PROVIDERS`. Each conversion is Reddit's own total of its click-through and
    view-through counts, as its Ads Manager shows it, with the one value Reddit gives for both. It
    reads no video, lead or link-click column, so no such binding lists it. The Channel field
    template counts it as paid social.
75. **Criteo is a source** (#346). It's added to the bindings it fills, each read on its own:
    `AD_PROVIDERS`, the ad group re-cut (facts and actions; Criteo's ad sets are its ad groups),
    its post-click purchases in `ad_conversions` and `ad_conversion_value` (`SELF_CREDITED`), and
    `CONVERSION_PROVIDERS` and `PURCHASE_ACTION_PROVIDERS`. Criteo separates sales after a click
    (`SalesPc30d`) from sales after a display (`SalesPv24h`), so they land as two actions, never
    added together: only post-click is classed PURCHASE, and a brand that wants post-view counted
    picks it as a purchase action. Criteo isn't in `DISJOINT_ACTIONS`, so the two aren't summed as
    if they couldn't overlap. It reads no video, lead or link-click column, so no such binding lists
    it. The Channel field template counts it as programmatic.
76. **AdRoll is a source** (#347). It's added to the bindings it fills, each read on its own:
    `AD_PROVIDERS`, its click-through purchases in `ad_conversions` and `ad_conversion_value`
    (`SELF_CREDITED`), and `CONVERSION_PROVIDERS` and `PURCHASE_ACTION_PROVIDERS`. It reads by
    campaign only, so no re-cut lists it. AdRoll separates conversions after a click
    (`clickThroughs`, `clickRevenue`) from conversions after a view (`viewThroughs`, `viewRevenue`),
    so they land as two actions, never added together: only click-through is classed PURCHASE, and
    a brand that wants view-through counted picks it as a purchase action. AdRoll isn't in
    `DISJOINT_ACTIONS`. It reads no video, lead or link-click column, so no such binding lists it.
    The Channel field template counts it as programmatic.
