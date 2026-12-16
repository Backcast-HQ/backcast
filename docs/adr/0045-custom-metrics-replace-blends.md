# 0045. Custom metrics replace blends

- Status: Accepted (2026-12-16)
- Amends: [0042](0042-never-blend-sources.md) (blends, ready-made blends and the move to sources
  go; a number across sources is a team's custom metric) and
  [0044](0044-every-source-dimensions-and-metrics.md) (Decision 9: a custom metric may read any
  sources, and is never saved as a blend). Follows [0014](0014-custom-dimensions.md): custom
  metrics live on the Fields page beside custom dimensions and lookups.
- Date: 2026-12-16

## Context

ADR 0042 made every catalog metric read one source and made the **blend** the only way two
sources' numbers become one: a `blends` table, a Blends section on the Fields page, a blend mark,
`blend.<key>` keys, `meta.blends` and `parts` in query answers, ready-made blends offered at brand
setup and on the Overview, blend templates shared across brands, and a move to sources that
rewrote saved reports and targets on open and offered blends in place of totals. ADR 0044 then
added custom metrics (`metric.<key>@<source>`) and made any custom metric that read a second
source a blend: the builder switched to "Save blend" and saved it in `blends`.

The maintainer reviewed the result on December 16, 2026:

> You need to remove all of the blending, all of the automatic blending that you just made up, and
> use the custom dimensions that we set up. I don't want a feature switch. I want you to remove all
> that garbage code that you wrote.

And, asked what that means in practice, settled these:

1. A team's **custom metric** (ADR 0044, Decision 9) may read **any sources** the team picks.
   There is no separate blend concept: no `blend.<key>` keys, no Blends section, no blend mark, no
   "Save blend" switch, no `meta.blends`, no parts shown separately, no ready-made blend offers,
   no blend templates or sharing, no `blends` or `blend_changes` tables. A custom metric that
   crosses sources is just a custom metric, on the Fields page beside custom dimensions and
   lookups.
2. **Saved reports, targets and templates with bare keys** (`spend`): drop the code that moves
   them to sources on open, and with it the blend offers in place. Bare keys stay refused
   (`400 source_required`, #400). A saved module naming a bare key shows a plain "pick a metric"
   state. No migration is built for them.
3. **Backcast never combines sources on its own.** Every catalog metric reads one source. The
   only number across sources is one a team built as a custom metric.
4. **No feature switches.** Nothing in this ADR is behind a flag.

## Decision

### 1. A custom metric reads any sources

A custom metric is built in the builder on the Fields page from any metric with its source, a
sheet's column, a picked field or another custom metric, filtered and calculated to any depth, as
ADR 0044 Decision 9 says. What changes:

- **Its key says its source when it has one.** A custom metric that reads one source is asked for
  as before, `metric.<key>@<source>` ("Purchases · GA4"). One that reads more than one is asked
  for as `metric.<key>`, with no source, since no one source answers it. `custom_metrics.source`
  is null for it. `CustomMetricQueryKey` takes both shapes, additive to `/v1`. A key is unique per
  brand whatever its source, as now.
- **The builder saves a custom metric whatever it reads.** No notice that it "will be a blend", no
  "Save blend" button, no blend key preview: the preview shows the key it will save
  (`metric.purchases@ga4` or `metric.paid_cost_per_order`) and the sources it reads.
- **Edits.** A metric made on one source keeps reading that source, as now: what reads it names it
  by its source. One made on several sources may be edited to read any sources, since its key
  names none.
- **Answered as custom metrics are.** The semantic layer unfolds the tree to sourced keys, reads
  each through the sourced query (each converted to the brand's currency per row and day before
  any arithmetic) and calculates once per period and group: a ratio is a ratio of sums, never an
  average. A value null for want of an FX rate, a dimension or a period nulls what reads it, as
  now.
- **Overlap still warns.** Ad platforms credit themselves. A custom metric that adds more than one
  platform's self-credited values (`ad_conversions`, attributed `orders`) carries the
  `attribution_overlap` warning, as calculated blends did.
- **No parts.** Query rows carry only values. `parts` and `meta.blends` go; `meta.metrics` lists
  each custom metric asked for, with `source` (null when it reads several) and `sources`, the
  sources it reads, so a reader can see what it adds up. Its definition is there too.
- **No templates or sharing.** A workspace template of a custom metric (a row with a null
  `brand_id`) is not built on: nothing in the app makes one.

### 2. Blends go

Everything ADR 0042 Decisions 4 and 5 and ADR 0044 built for blends is removed: the `blends`,
`blend_changes` and `blend_offers` tables, `blend.<key>` keys, `QueryBlend`, `meta.blends`, row
`parts`, the Blends section and its editor, change log, templates and sharing, the blend mark,
ready-made blends and their offers at brand setup and on the Overview, the blend tools in MCP and
the assistant, and blend handling in reports, targets and CSV exports. A catalog metric that
divides one source by another (whole-store ROAS, cost per order, cost per lead) answers nothing,
as now, and its refusal says to build it as a custom metric. A library of ready-made custom
metrics (ROAS, CAC, MER) is a later, separate change: nothing here builds presets.

### 3. Existing blends become custom metrics

Blends shipped in 0.16 only behind an off-by-default flag, so real data is unlikely, but a
migration keeps what there is. For each row of `blends`:

- a **sum** becomes a custom metric that adds its parts, left to right;
- a **ratio** becomes its numerator's sum divided by its denominator's sum, times its multiplier
  (left out when the multiplier is 1);
- a **calculated** blend keeps its tree;
- a sum or ratio of one part is that part times 1, since a custom metric's tree calculates or
  filters at its root.

Each keeps its brand, key, label, unit, direction, archive state, who made and changed it and
when, and is asked for as `metric.<key>`, with a null source. Its change log becomes one `created`
entry with its definition as it stands (and `archived` if it is): a blend's log recorded parts
added and removed, which a custom metric's log has no shape for. Every saved `blend.<key>` is
rewritten to `metric.<key>`: in reports' drafts, locked definitions and versions, report
templates, targets, and custom metrics' definitions and change logs. A blend whose key a custom
metric of the same brand already has isn't copied (the two shared one key space, so none should
exist), and what read it shows "pick a metric". Offers are dropped. The down migration recreates
the tables empty; it doesn't move custom metrics back.

### 4. No move to sources on open

The one-off move to sources goes: the job the web app ran as it started, the rewrite of a report
when it's opened or edited, the blend offered in place of a total, and the record of which brands
were moved. A saved report, Dashboard, template or target that still names a bare key (`spend`)
keeps it: a module shows "pick a metric", a target isn't measured (`source_required`), and the API
refuses the key as #400 does. Nothing rewrites them.

### 5. Unchanged

- Every catalog metric reads one source, and its key names it (ADR 0042, Decisions 1 to 3).
- Custom dimensions and lookups (ADR 0014, 0043) group sourced metrics; grouping never adds
  sources.
- An effort whose links span platforms reads them together, the team's explicit choice in linking
  them (ADR 0042, settled answer 4). This ADR doesn't change it; it no longer reuses blend code.

## Consequences

- One concept, not two. A team that wants a total across sources builds a custom metric, and it's
  shown, formatted, targeted and exported like any other metric.
- Less code: the blend tables, the offers, the move to sources and their UI go.
- A cross-source number no longer opens to its parts. A team that wants them side by side adds
  each source's metric beside it.
- Saved bare keys are the team's to fix by picking a metric; nothing fixes them for them.

## Build order

1. This ADR.
2. Custom metrics over several sources: the key grammar, a nullable source, the semantic layer's
   check and evaluation, the builder, the demo's custom metrics, targets on `metric.<key>`.
3. The move to sources and blend offers go, with their tables.
4. Blends become custom metrics (the migration above), and blends go everywhere else, with their
   tables.

## Amended at build

Step 2 (custom metrics over several sources) settled these:

1. **Migration 0091.** `custom_metrics.source` is nullable, and a target's key may be
   `metric.<key>` with no source. Its down drops custom metrics with no source, and targets on
   them, since 0090's column and check can't hold them.
2. **The check answers the sources.** `checkCustomMetric` (and the db helpers' `CustomMetricCheck`)
   answers `{ sources }` rather than one source. `createCustomMetric` stores the one source when
   there's exactly one, and null otherwise. `builtMetricKey` no longer says `blend`.
3. **Where a key without a source counts as named.** `metric.<key>` is never a bare key: the query
   API's `source_required` check, the report definition's and the goals package's `namesSource`,
   and the web app's target labels and checks treat it as they treat a sourced key. A custom metric
   across sources is labeled by its own name alone, with no "· source".
4. **Blends stay until step 4.** A calculated blend made before this ADR is still edited in the
   builder (`editBlendSteps`), and a new custom metric still can't take a key a blend has, so the
   copy in step 4 never collides. The demo makes **Paid cost per order** as a custom metric unless
   an earlier load made it a blend.

Step 3 (no move to sources, no offers) settled these:

1. **Migration 0092** drops `blend_offers` and `source_migrations`. Its down brings them back
   empty. A target's change log (`target_changes`) and `report_versions.by_backcast` stay: they're
   history, and the History screens still name Backcast's entries.
2. **Saved `offered_blends`.** A module saved by the move to sources may carry `offered_blends`.
   The report schema still accepts it so the report opens, and nothing reads or shows it.
3. **"Pick a metric".** A module whose query is refused with `source_required` says "Pick a
   metric: Spend names no source. Edit the report and pick it on its source, or a custom metric."
   (`pickAMetric` in `apps/web/lib/report-run.ts`), rather than the API's refusal.
4. **Starters.** The starters and an unedited Dashboard no longer put an accepted ready-made blend
   in place of a total: a total no one source answers is left out.
5. **Removed with it.** `pointTargetsAt` and `linkProviders` (goals), `rewriteReport` (db),
   `migrateDefinition` and the rest of `@backcast/reporting`'s migrate module, and the core shapes
   `OfferPrevious`, `OfferReplaces` and `SourceMigrationSummary`. `TargetChangeDetail` moves to
   `packages/core/src/target-changes.ts`.

Metric templates, the later change Decision 2 names, were the maintainer's request on December 16,
2026: "These aren't presets we choose. These are preset templates users can choose to calculate
and store the data." Built as:

1. **A list a person opens.** **Metric templates** on the Fields page lists them; Backcast never adds,
   offers or applies one on its own, at brand setup, on a connection or anywhere else. Picking one
   and saving it makes the team's own ordinary custom metric, stored as its formula (no stored
   values, no new table) and checked by `checkCustomMetric` as the builder's are. Nothing links it
   back to the template: it's renamed, edited and archived like any other.
2. **One variant per source, named by it.** "ROAS (Shopify sales)" is Shopify's net sales over ad
   spend, "ROAS (GA4 sales)" GA4's purchase revenue over it. A variant whose sources the brand
   lacks is shown grayed, saying what to connect. Ad spend, clicks and impressions are each ad
   platform's, added up over the platforms the person ticks: every one the brand has is ticked to
   start, and nothing is saved until they save.
3. **Definitions in code.** `METRIC_TEMPLATES` in `@backcast/semantic` (`metric-templates.ts`),
   each read only from catalog metrics with their sources (never a rate, never an internal input),
   so a template can't make what a person couldn't build by hand. A template's formula is built on
   the server from the template and the ticks (`addTemplateMetric`), never sent by the browser.
   Variants with no catalog input are left out: no Shopify sessions (Shopify's revenue per session
   and conversion rate read GA4's), no GA4 new customer revenue, and no email metric but
   Klaviyo's.
4. **Custom dimension templates too.** **Field templates** lists Channel, Funnel stage and
   Campaign type (`FIELD_TEMPLATES` in `@backcast/core`): ADR 0014 rules over the platform, the
   campaign type and the campaign name. **Use** opens the field editor with the rules filled in,
   to change before saving; saved, it's the brand's own field, unlinked from the template.

Step 4 (blends become custom metrics) settled these:

1. **Migration 0093** copies blends as Decision 3 says, with each copy's id the blend's, and
   rewrites every quoted `"blend.<key>"` to `"metric.<key>"` in reports' drafts and locked
   definitions, report versions and templates, custom metrics' definitions and change logs, and
   targets' keys. A target's key may no longer be a blend's. A target's change log keeps its old
   entries as they were: one that pointed a target at a blend names the custom metric of that key.
2. **Saved `offered_blends` stay readable** (step 3), and so does `blend_unnamed` in an answer the
   assistant checked before: it reads as a number that didn't check.
3. **Efforts across platforms** keep adding their links' platforms, with each platform's part, as
   settled answer 4 of ADR 0042 says, without the blend mark. `@backcast/semantic` has its own
   small sum and ratio for them in `efforts.ts`, and the overlap warning moves to `overlap.ts`,
   shared with custom metrics.
4. **The assistant's check** keeps flagging a number made by adding sources. A custom metric
   across sources is the team's, so its number is stated as it comes, with no further check.
