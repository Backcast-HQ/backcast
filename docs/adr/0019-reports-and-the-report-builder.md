# 0019. Reports and the report builder

- Status: Accepted
- Amends: [0009](0009-semantic-layer-and-query-api.md): the query API gains built-in breakdowns by
  `platform` and `campaign_name`, and `filter` may be a list, all of which must match. Both are
  additive.
- Date: 2026-12-09
- Amended: 2026-12-10, [Draft and publish](#amendment-draft-and-publish-2026-12-10): readers
  only ever see a published version.
- Amended: 2026-12-10, [Host templates](#amendment-host-templates-2026-12-10): the seams a host
  uses to offer templates, lock reports made from them, and propose their updates.

## Context

Backcast has one report: a fixed monthly page per brand (`/w/<slug>/b/<brand>/report`) with the
Overview's headline metrics against the month before and the same month last year, the targets of
the engagements that ran, and one metric by day. Everyone gets the same page. Agencies build their
own reports, tab by tab, for each brand, and today they leave Backcast to do it.

The earlier in-house tool has a report builder that people use every month. What it does well:

- Every module is one query (fields, a breakdown, filters, a sort, a row limit, a comparison) plus
  display settings, so one settings panel edits them all and a new chart is a new renderer, not a
  new data path.
- The browser never sends a query. The server builds each module's query from the stored report,
  so a shared view can only ask for what the report shows.
- Each module succeeds or fails on its own: a field a brand lacks empties that module with the
  reason, never the page, never a zero.
- Stored modules are checked on every save and every read, and every problem is reported in words.
- Starter pages (Summary, Site Traffic, Paid Media, Organic Search) give a report something to start
  from, and adding one says which fields the brand lacks.
- A live preview on the brand's own data, a moment after each edit.

Where it's clumsy:

- A module is one flat object with about fifty optional settings, checked by hand in 400 lines.
  Most settings apply to one or two types, and the checker has to refuse each wrong combination
  ("lines are set on combo charts only"). It's easy to store something no renderer understands.
- Layout is a 12-column grid with spans, row heights, pixel heights and nested columns, edited by
  drag and drop. It's built for a desktop mouse; on a phone the builder can't be used and a report
  is a long scroll of squeezed cards.
- Fields are platform field names (GA4's `ecommercePurchases`, `screenPageViews`), so a report reads
  one platform's idea of a metric, and two modules can compute the same ratio two ways. Module
  formulas let each chart invent its own ROAS.
- Targets don't reach reports at all.
- Draft, publish, versions and snapshots each have their own screens, and templates are saved into
  a shared table any report can overwrite.

Backcast has what the in-house tool lacked: one metric catalog and one semantic layer (ADR 0009),
targets with an audience (ADR 0011, 0012), brand types (ADR 0012) and custom dimensions (ADR 0014).
A report builder should read through those, not around them.

## Decision

### The report definition

A report is a definition: versioned JSON, validated by Zod schemas in `packages/reporting`. The
package holds no database or Node code, so the builder checks a definition in the browser with the
same schemas the server saves with.

```jsonc
{
  "version": 1,
  "controls": [
    // a preset, or { "from": "2026-11-01", "to": "2026-11-30" }
    { "id": "dates", "type": "date_range", "default": "last_month", "interactive": true },
    { "id": "vs", "type": "compare", "default": "previous_period", "interactive": true },
    // a dimension filter: built in, or one of the brand's custom dimensions
    {
      "id": "platform",
      "type": "filter",
      "dimension": "platform",
      "default": [],
      "interactive": true,
    },
    {
      "id": "funnel",
      "type": "filter",
      "dimension": "funnel",
      "default": ["Top"],
      "interactive": false,
    },
  ],
  "tabs": [
    {
      "id": "summary",
      "name": "Summary",
      "modules": [
        { "id": "kpis", "type": "kpis", "metrics": ["revenue", "orders", "roas"], "targets": true },
        {
          "id": "trend",
          "type": "chart",
          "chart": "line",
          "metrics": ["revenue"],
          "width": "full",
        },
      ],
    },
  ],
}
```

- A report has 1 to 12 tabs. A tab has a name and up to 40 modules, in order.
- A module is one of a closed set of types, as a Zod discriminated union on `type`. Each type has
  only the settings it uses, so a setting can't be stored on a module that ignores it.
- Metric keys are catalog keys or `custom.` keys (ADR 0015), checked for shape on save. Whether a
  brand has a source for one is answered when the report runs, by the semantic layer, as it is
  everywhere else: a module whose metric has no source says so.
- A breakdown names `platform`, `campaign_name`, or one of the brand's custom dimensions by key
  (ADR 0009, 0014).
- Every module has a stable `id` (unique in the report), an optional `title`, and a `width`:
  `full`, `half` or `third` of the row on wide screens. Below 640 px every module is full width,
  in tab order. There are no row heights, pixel sizes or nested columns.
- `version` is the format's version. A later version ships with a function that upgrades the
  earlier one on read; the stored JSON is rewritten only when the report is next saved.
- Parsing is per module. A stored module that no longer parses (a later release removed a
  setting, someone edited the row by hand) renders as an error card naming the problem, and the
  rest of the tab still renders.

### Modules

| Type      | Shows                                                                                                                                            | Settings                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `kpis`    | 1 to 8 numbers, each with its change against the comparison, a small trend line, and progress against its target when the brand has one in range | `metrics`, `targets` (show target progress), `spark`                                                              |
| `chart`   | Metrics over time, as `line`, `bar` or `area`, with the comparison period drawn faintly behind; or one metric by a breakdown, as bars            | `chart`, `metrics` (1 to 4), `granularity` (`auto`, `day`, `week`, `month`), `breakdown` (then 1 metric), `limit` |
| `table`   | Rows by a breakdown or by period, a column per metric, a totals row, and the change per column                                                   | `rows` (`{ "breakdown": key }` or `{ "period": granularity }`), `metrics` (1 to 12), `sort`, `limit`, `totals`    |
| `targets` | The targets of the engagements and efforts that ran in the range, with their progress                                                            | `engagement` (optional: one engagement, or all)                                                                   |
| `text`    | A heading and paragraphs a person wrote                                                                                                          | `title`, `body` (plain text, blank lines between paragraphs, up to 5,000 characters; never rendered as HTML)      |

Every data module also takes:

- `filters`: up to five fixed filters of its own, each a dimension (built in or custom) and the
  values it keeps, sent with the report's filter controls as the query API's list of filters.
- `ignore_controls`: the ids of report controls this module doesn't follow. A module that ignores
  the date range control takes its own fixed `range`; one that ignores the comparison control takes
  its own `compare`.
- `range` and `compare`: the module's own, fixed, used only when it ignores the report's control.
- `revenue_scope` and `revenue_basis`, as the query API takes them (ADR 0009, 0016).
- `directions`: per metric, `up`, `down` or `neutral`, overriding the catalog's default for how a
  change is colored and worded.

There are no module formulas. A ratio a report needs belongs in the catalog, so every module,
target, export, the API and the AI compute it the same way. A custom metric is a sheet column
(ADR 0015). If agencies need ad hoc ratios, that's a catalog decision in its own ADR.

### Controls

The person building a report decides what its controls are and which of them a viewer can change.
A report's `controls` is a list, up to 12, in the order they show above the tabs:

| Type         | Holds                                                                                   | Default                                    |
| ------------ | --------------------------------------------------------------------------------------- | ------------------------------------------ |
| `date_range` | the days every module reads (exactly one per report)                                    | a preset, or fixed `from` and `to` days    |
| `compare`    | what every module compares with (exactly one per report)                                | `previous_period`, `previous_year`, `none` |
| `filter`     | a dimension (`platform`, `campaign_name` or a custom dimension) and the values it keeps | values; empty keeps every value            |

- Every control has an `id`, an optional `label`, a `default` and an `interactive` flag. An
  interactive control is one a viewer can change, in the app and on a share link. A locked one is
  fixed at its saved default for everyone, and shows as a plain statement ("Platform: Meta Ads"),
  not a picker.
- Presets are `last_7_days`, `last_28_days`, `last_30_days`, `last_90_days`, `this_month`,
  `last_month`, `this_quarter`, `last_quarter`, `year_to_date` and `last_12_months`. Each ends
  yesterday in the brand's reporting time zone; the semantic layer cuts any range to complete days
  and says so (ADR 0009).
- A report has at most one filter control per dimension. A filter control applies to every data module that doesn't ignore it. A module with its own
  filter on the same dimension keeps the values both allow; with nothing in common it shows
  nothing, and says why. Filters on different dimensions all apply.
- The in-house tool's controls also had a numeric slider and a text search, both over GA4 fields
  read live; Backcast reads the warehouse through the semantic layer, whose filters keep listed
  values, so neither has a counterpart. It has no metric toggles.

What a viewer picks in an interactive control is kept in the URL, so a link carries the view it
was copied from:

- `tab`: the tab's id.
- `c`: JSON keyed by control id: a preset name or `{ "from", "to" }` for the date range, a mode
  for the comparison, a list of values for a filter.

One parser, in `packages/reporting`, reads the URL for the team's view and for a shared view. It
keeps a value only for a control that is interactive and only in that control's shape: a value for
a locked control, an unknown id, or a malformed value is dropped and the default stands. So a
viewer can change only what the builder made interactive, and only within it:

- A viewer's pick in an interactive filter replaces its default, on that control's own dimension
  only, and can be as wide as every value (an empty pick). A builder who wants a scope fixed locks
  the control or puts a fixed filter on the module; a viewer can't change either.
- The picker offers the values the brand's data has for that dimension in the range, read with the
  report's locked filters applied, so it never lists a value they keep out. A value typed into the
  URL that the brand doesn't have simply matches nothing.
- A filter whose value is empty keeps every value: the compiler sends no filter for it.
- No control can change which brand, metrics, modules or targets a report reads. Internal targets
  never reach a shared view (below), whatever the controls say.

### How modules compile to semantic queries

`packages/reporting` compiles a module and the controls' values (each interactive one as the viewer
set it, each locked one at its default, those the module ignores left out) into one or more
`QueryRequest`s (the query API's request, `packages/core`). It's a pure function, unit
tested type by type:

| Module                 | Requests                                                                                                             |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `kpis`                 | `granularity: total` with `compare` and `targets: true`; with `spark`, a second at `day` (or `week` past 92 days)    |
| `chart` over time      | the chosen granularity (`auto`: day up to 31 days, week up to 182, then month) with `compare`                        |
| `chart` by a breakdown | `granularity: total`, `group_by` the breakdown, with `compare`                                                       |
| `table` by a breakdown | `granularity: total`, `group_by` the breakdown, with `compare`; totals come from a second request without `group_by` |
| `table` by period      | the period granularity, with `compare`; totals from a second request at `total`                                      |
| `targets`              | no query request: it reads targets and progress through `@backcast/goals`, as the monthly report does today          |

Rules the compiler and the runner keep:

- The server builds every request from the stored definition and the URL's controls. The browser
  never sends a query, a metric or a dimension, so a viewer can change only the controls the
  report makes interactive, and never ask for a metric, dimension or module the report doesn't
  show. An interactive date range is the viewer's to choose, up to the query API's limit (1096
  days, nothing before 2000); a builder who wants a fixed period locks the control.
- Requests run through `runQuery` in process, inside `withWorkspace`, exactly as `POST /v1/query`
  does. Identical requests within one render run once.
- Totals rows are their own request, never a sum of the rows in the browser, so a rate's total is a
  ratio of sums and a top-N table's total still counts every row.
- Sorting, the row limit and "Other" are applied to the answer's rows by the runner, in exact
  decimals.
- Each module succeeds or fails on its own. A module whose request the semantic layer refuses (a
  metric that isn't in the catalog, a dimension the brand removed) shows the reason; the other
  modules render. Warnings (`unbound_metric`, `not_by_dimension`, `sync_behind`,
  `missing_fx_rate`, `attribution_overlap`) show on the module they affect.
- Targets are read as the viewer's reader (below), and never as anything wider.

### Who sees which targets

The runner takes a `reader`, as `runQuery` does (ADR 0011, 0012): `shared` sees shared targets only,
`internal` sees every target.

- In the app, a report opens as `shared`, the audience reports go to. A member can turn on
  "Show internal targets" (`internal=1`, as on the monthly report today), and internal targets then
  show marked **Internal**.
- A shared view (below) is always `shared`. Its reader is set by the route, never read from the URL
  or the definition.

### Storage

`reports` (migration 0035):

| Column                     | Notes                                                                                     |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| `workspace_id`, `id`       | primary key (`workspace_id`, `id`), as every tenant table                                 |
| `brand_id`                 | composite foreign key to `brands` on (`workspace_id`, `brand_id`), deleted with the brand |
| `name`                     | 1 to 120 characters                                                                       |
| `definition`               | `jsonb`, the definition above                                                             |
| `template_key`             | nullable: the starter it began from, for the record only                                  |
| `created_by`, `updated_by` | the members who made and last saved it                                                    |
| `created_at`, `updated_at` | `updated_at` is the builder's conflict check                                              |

- RLS on, with the workspace policies every tenant table has (ADR 0001) and `system_all` for
  `backcast_system` (ADR 0018).
- The database helpers in `packages/db` parse a definition before they write it and refuse one that
  doesn't parse. The database doesn't check the JSON's shape, so a format change never needs a
  migration.
- A save sends the whole definition with the `updated_at` it was loaded at. If someone saved since,
  the save is refused and the builder says who and offers to reload.
- Anyone in the workspace (owner, admin or member) can read, create, edit and delete a brand's
  reports, as they can engagements and targets.
- Saves go to a draft; readers see a published version. See
  [Draft and publish](#amendment-draft-and-publish-2026-12-10).

### Starter templates

A starter is a definition in code, in `packages/reporting/src/starters`, reviewed like the catalog.
Each has a key, a name, a description, the brand types it suits (`online_store`,
`lead_generation`, `both`; ADR 0012), and the providers it reads.

| Starter        | For                        | Shows                                                                                                 |
| -------------- | -------------------------- | ----------------------------------------------------------------------------------------------------- |
| Monthly report | every brand                | the brand type's headline metrics against the comparison, targets, and the first metric by day        |
| Summary        | every brand                | headline numbers by funnel stage (reach, visits, results), sessions and results over time, paid media |
| Site traffic   | every brand                | sessions, page views and organic sessions over time, by period                                        |
| Paid media     | brands with ad accounts    | spend, impressions, clicks, CTR, CPC, results and cost per result, over time and by channel           |
| Organic search | brands with Search Console | search impressions, clicks and CTR, over time and by month                                            |
| Email          | brands with Klaviyo        | delivered, opens, clicks and the rates, over time                                                     |
| Store sales    | online stores              | gross sales, discounts, returns, net sales, orders and AOV, by period                                 |
| Leads          | lead generation brands     | leads, cost per lead and spend, over time, with targets                                               |

- Starters are written per brand type where the headline differs: an online store's Summary leads
  with revenue and orders, a lead generation brand's with leads and cost per lead, and `both` shows
  both.
- Starters break down by channel only where the brand has a `channel` custom dimension; otherwise
  that module is left out when the report is made. A starter never makes a custom dimension.
- "New report" offers a blank report or a starter. The picker shows each starter's tabs and
  metrics, puts first the ones that suit the brand's type, and says which of its metrics the brand
  has no source for yet, before anything is made.
- Making a report from a starter copies the definition into the new row. Later changes to the
  starter in a new release don't change reports already made from it.
- Starters come from a template source: an object with a `name` and a `list(brand)` function.
  The core ships one, the starters in code. The report picker reads every registered source, so a
  later source (a workspace's own saved templates, or one a hosted deployment adds through
  `packages/plugin-api`) needs no change to the picker. No plugin-api service is added now.

### The monthly report becomes a starter

`/w/<slug>/b/<brand>/report` keeps working. It renders the Monthly report starter for the brand's
type without saving anything, with `?month=YYYY-MM` read as a custom range for that month and
`?internal=1` as today. It gains what every report has (tabs, controls, CSV), and a **Save as a
report** button makes it a saved report the team can change. Once the builder is on by default, the
brand menu's Report link goes to the brand's reports list, and the fixed page's own code is
removed.

### CSV export

Every data module has **Download CSV**: the same requests as the module shows, as a CSV of its rows
(period or breakdown value, then each metric, then each comparison value when compared), values as
exact decimal strings, with no currency symbols. Text that starts `=`, `+`, `-`, `@`, tab or
return is prefixed with `'`, so a campaign or dimension value can't run as a spreadsheet formula.
It's a route handler in the app, behind the same membership checks as the page.

### Shared views

Share links are a separate decision (ADR 0020). Whatever a link is, its page renders a saved report
read-only with the same renderer, with these rules from this ADR:

- The route resolves the link to one report and its brand, and renders that report's latest published
  definition. It never takes a definition, tab list or module from the request.
- The reader is `shared`, set by the route.
- It shows exactly the controls the report marks interactive, read from the URL (`tab`, `c`) as
  in the app; locked controls stay at their defaults. `internal` is ignored.
- No builder, no **Save as a report**, no links into the app.
- Whether a shared view offers CSV is ADR 0020's call; if it does, it uses the same handler with
  the `shared` reader.

### Core and PRO

Core (this repo): the definition format, the builder, any number of reports per brand, tabs,
modules, controls, the starters in code, the monthly report as a starter, CSV export of a module,
and the renderer a shared view uses.

PRO (`backcast-cloud`, never here): scheduled branded reports and their PDFs, AI narrative, the
agency template library and applying a template to many brands at once, white-label and custom domains. They
build on the definition and the renderer through `packages/plugin-api`.

### Behind a flag

The builder ships in small pull requests behind `BACKCAST_REPORT_BUILDER=on`, off by default. With
it off, nothing changes: the brand menu's Report link and the fixed monthly page work as today, and
the new routes answer 404. The flag goes once the stack is complete and the monthly report is a
starter.

_The flag was removed on December 11, 2026 (#185): saved reports are always on, the brand menu's
Report link is gone, and `/report` redirects to the brand's reports list._

## Consequences

- A report reads through the catalog and the semantic layer, so its numbers match the Overview,
  targets, exports, the API and the AI. A metric added to the catalog is in every report's picker.
- A definition can only hold what a renderer draws, and the browser and the server check it with
  one schema.
- Reports are usable at 375 px: the builder edits a module in a dialog, and moves it up or down with
  buttons as well as by dragging.
- Breakdowns are as rich as the semantic layer: custom dimensions, and `platform` and `campaign_name`
  once the semantic layer has them. Only metrics read per campaign split by a custom dimension or a
  campaign; the others answer null with `not_by_dimension`, as today.
- No module formulas means some charts the in-house tool allowed need a catalog metric first.
- A new module type or setting is a change to `packages/reporting`'s schemas, its compiler and a
  renderer, each tested; an additive one needs no format version.
- The fixed monthly page's code goes away once the starter replaces it.

## Settled at acceptance

A maintainer accepted this ADR on December 9, 2026, with these answers to its open questions.

1. **Built-in breakdowns.** The semantic layer gains two built-in breakdowns, `platform` (the
   connection's provider) and `campaign_name` (the platform's campaign, by name), amending ADR 0009. `group_by` and a filter's `dimension` take either one or a custom dimension's key. The
   keys can't collide: both are campaign field names, which custom dimension keys refuse (ADR
   0014). `platform` splits every bound input, since every fact row has a connection;
   `campaign_name` splits only inputs read per campaign, like a custom dimension. This is additive
   to `/v1/query`.
2. **More than one filter.** The query API's `filter` also takes a list of filters, all of which
   must match. A single filter object still means what it meant. A module's own filters and the
   report's filter controls are all sent.
3. **Draft and publish.** Later. Edits save directly, and a shared view shows what's saved. A
   `report_versions` table and a **Publish** button can be added without changing the definition.
   _Replaced on December 10, 2026 by [Draft and publish](#amendment-draft-and-publish-2026-12-10)._
4. **Who can edit.** Any workspace member can create, edit and delete reports. Brand-scoped roles
   are PRO.
5. **Controls are the builder's.** After acceptance, a maintainer set how controls work: the report
   holds its controls (date range, comparison, and filters on any dimension), each with a default
   and an interactive flag, and a viewer, on a share link too, can change only the interactive
   ones. Modules can ignore a control or carry fixed filters of their own (Controls, above).

The flag `BACKCAST_REPORT_BUILDER`, off by default, stands. _(Removed on December 11, 2026, #185.)_

## Amendment: draft and publish (2026-12-10)

- Status: Accepted

### Context

Saving straight to what readers see works for one person building a report alone. It doesn't
work for a team that edits a report the people they report to already read. A half-made change
shows up on a share link, a stray edit can't be undone, and nobody can tell which version went
out. The in-house tool this builder is measured against keeps a draft, publishes numbered versions,
and lists every save with a way to restore it. The builder should do the same.

### Decision

**A draft, and published versions.** Each report has one draft, which the builder edits, and zero
or more published versions, numbered 1, 2, 3 and so on. The builder saves the draft automatically
as you edit: after a pause of about a second, and when you leave the page. **Publish** makes the
draft the next version. **Discard** puts the draft back to the latest published version.
**View** opens the published report. Until the first publish there's nothing to discard to or
view, so neither is offered. A new report, whether blank, from a starter or saved from the
monthly report with **Save as a report**, starts as an unpublished draft.

**Who reads what.**

- Readers only ever read a published version. That covers share links (ADR 0020), the query API,
  the MCP server, the AI assistant and anything a PRO plugin renders (scheduled reports,
  white-label). They all read the latest published version.
- The team sees the published version on the report's page too. A badge there names the version,
  and an **Edit** link opens the draft.
- The builder's preview renders the draft with real data, through the same renderer and queries.
- A report that has never been published shows its draft to the team only, labeled **Draft, not
  published**. Nothing outside the app can read it:
  - a share link can't be made to it;
  - the API, MCP and AI don't list it, and asking for it by id answers not found;
  - as a defensive check, a link that somehow names it answers like a link that doesn't open.
    No path leads there: nothing unpublishes a report, and the migration publishes every
    existing one.
- CSV export and printing use the version the page is showing. The shared view's handlers
  always read through `getPublishedReport`. In the app, the CSV route reads the published version
  unless a signed-in member asks for the draft (`draft=1`, from the builder's preview). The
  shared view never accepts `draft`.

**Share links follow the latest published version.** A link names a report, not a version. When
a new version is published, the link shows it the next time it's opened. A link never shows a
draft. A link's saved control values (ADR 0020) are read against the version it opens: a value
for a control that version no longer has, or now locks, is dropped, and the version's default
stands. Publishing a version never stops a link from opening.

**History.** Every save of the draft is kept as an entry in the report's history, along with
every publish. Each entry records the name, the definition, who saved it and when.

- Saves are coalesced so autosave doesn't keep one entry per pause. A save replaces the
  report's most recent history entry only if that entry is a draft save by the same person, made
  less than five minutes ago. Otherwise it adds a new entry. A publish always adds its own
  entry.
- **Restore** copies an entry into the draft. The draft being replaced is saved to history first,
  so restoring never loses work.
- Published entries are kept for good. On each save, unpublished entries beyond the latest 200
  of a report are pruned, oldest first.

**Conflicts.** Every change to a report sends the `updated_at` the builder last saw, and is
refused if the report has changed since. That covers a save, **Publish**, **Discard** and
**Restore**. Each of them sets a new `updated_at` and returns it, and the builder sends that with
its next request, so a person's own autosaves never conflict with each other. Publishing therefore
publishes exactly the draft the person saw. When a change is refused, the builder:

- says who saved;
- stops autosaving;
- keeps the refused edits on the page.

The other person's save is in history. The refused edits are not, and reloading drops them, so the
builder says that before it reloads.

**Storage.** One migration, `0044`:

- `reports` gains `published_version` (an integer, null until the first publish).
- `reports.name` and `reports.definition` become the draft. The table doesn't otherwise change.
- `report_versions` holds history. It's a tenant table with RLS and `system_all`, like `reports`.
  Its columns:
  - `workspace_id`, `id`: the primary key (`workspace_id`, `id`), as on every tenant table;
  - `report_id`, with a composite foreign key (`workspace_id`, `report_id`) to `reports`,
    deleted with the report;
  - `version`: the version number for a publish, null for a draft save;
  - `name` and `definition`, checked by the same schema before they're written;
  - `saved_by` and `saved_at`;
  - `restored_from`: nullable, the entry a restore copied, by a composite foreign key that's set
    to null when that entry is pruned.
- A unique index on (`workspace_id`, `report_id`, `version`) where `version` is not null.
- Up publishes every existing report as version 1. It adds one `report_versions` row per
  report, with `version` 1, `name` and `definition` copied from the report, `saved_by` from
  `updated_by` and `saved_at` from `updated_at`. It then sets `published_version` to 1. What
  readers see today is what they see after it.
- Down first copies each report's latest published version back into `reports.name` and
  `reports.definition`, so the old single-definition model keeps showing readers only what was
  published. It then drops the table and the column. Unpublished drafts are lost on down,
  and so is a report never published, which the old model would have shown readers.

The definition format doesn't change. The database helpers gain `publishReport`,
`discardDraft`, `listReportHistory`, `restoreReportVersion` and `getPublishedReport`. Readers go
through `getPublishedReport` only.

**One unit per axis.** This makes explicit what the renderer already does. A `chart` module
draws each metric on its own chart, with its own value axis, so two units never share an axis.
**Combo charts:** a future `combo` module, with bars and a line, may put two series on one chart
with two value axes, but only when the series have different units. Each axis is labeled with
its unit. Two series in the same unit share one axis. No chart has more than two value axes. That
allows the spend-and-ROAS chart people ask for without ever putting two units on one axis.

### Consequences

- Editing a report people already read is safe: nothing they see changes until someone
  publishes.
- Every save can be recovered, and readers can be told which version they're looking at.
- The saved_report share link kind (ADR 0020) points at a report and always renders its latest
  published version. A link can't be made to a report that has never been published.
- Autosave adds writes. Coalescing keeps history to about one entry per five minutes of editing
  per person.
- The builder's **Save** button becomes a status ("Saved", "Saving…", or who else saved), plus
  **Publish** and **Discard**.

### Settled at acceptance

A maintainer accepted this amendment on December 10, 2026, with these points settled:

1. Draft and publish replaces "what's saved is what a shared view shows" (Settled item 3, above).
2. A report never published is visible only to the team.
3. Share links follow the latest published version.
4. Migration `0044` adds `report_versions` and `reports.published_version`.
5. Restoring keeps the current draft in history.
6. Combo charts may use two axes only when the two series have different units, each axis
   labeled with its unit.

7. Saved templates are split between editions, as below.

#### Saved templates

A maintainer settled which edition user-saved templates belong in, on the same day:

- **Core**: inside one workspace, a member saves a page (one tab) or a whole report as a template,
  with a name and "What it's for". Start with (New report) and Add tab show a **Your templates**
  section beside the built-in starters. Owners and admins edit, rename and delete them. Templates
  live in `report_templates`, migration `0046`, with RLS on `workspace_id` and the `system_all`
  policy every table has. Making a report or a tab from one copies its definition, as a starter
  does. Built-in starters stay in core.
- A saved page can land in a report it doesn't fit: `ignore_controls` ids the receiving report
  doesn't have are dropped, and a module whose dimension the brand lacks shows its usual error
  card. A report made from a saved template keeps `template_key` null, since the template may
  later be renamed or deleted; `template_key` names only a built-in starter.
- **PRO**: templates shared across workspaces, an agency library, locked templates, changes pushed
  out to reports already made from a template, and templates tied to branding. They plug in
  through `packages/plugin-api` only.
- **The seam**: the core's template list (starters in code, then the workspace's saved templates)
  leaves one place where a host adds more: a host service that returns extra templates for a
  brand in a workspace (listed per brand, like every template source), each marked with its source
  and whether it's read-only. The core doesn't add that service now; the list code only keeps the
  place for it.

## Amendment: host templates (2026-12-10)

- Status: Accepted

### Context

The saved templates above keep "one place where a host adds more". A hosted deployment wants to
offer templates the workspace didn't save: a library shared across workspaces, templates a report
must keep to, and changes to a template reaching the reports already made from it. Those features
are PRO and stay out of the core (ADR 0003). What the core needs is the seams they plug into, so
that a host can build them without reaching into the core's tables, and so that a self-hosted
install with no plugin behaves exactly as it does now.

There are three seams: a host lists templates, a report remembers the template it came from and
may be locked to it, and a host proposes a template's new version to the reports made from it.

### Decision

**1. A `reportTemplates` host service.** `HostServices` in `packages/plugin-api` gains:

```ts
reportTemplates?: (
  workspace: HostWorkspace,
  brand: { id: string; businessType: BusinessType },
) => readonly HostTemplate[] | Promise<readonly HostTemplate[]>;

interface HostTemplate {
  id: string; // the host's id: 1 to 64 of a-z, 0-9, - and _
  version: number; // a positive integer; a new version replaces the last
  library: string; // the section it's listed under, such as an agency's library name
  kind: "report" | "tab";
  name: string;
  purpose?: string; // "What it's for"
  definition: unknown; // a ReportDefinition; a page's has exactly one tab
  locked: boolean; // a report made from it keeps to it (seam 2)
}
```

- The core asks when it shows New report or Add tab, and again when it makes a report from a host
  template, so the report copied is the host's current one, never one the browser sent. Add tab
  copies a page from the list the builder was given, into a draft the member can change anyway.
- The core checks every template it gets back, as it checks a saved one: `checkDefinition`, a page
  with exactly one tab, the id, version and text lengths. A template that fails is left out and
  logged with its id and problems, never shown. So is a second template with the same id, and a
  locked page: a lock covers a whole report, so only a `report` may be locked.
- Host templates join the list at the one place saved templates do (`templateChoices`), after the
  workspace's own, each under its `library`. A locked template says so in the picker. Until seam 2
  ships, the core leaves locked templates out, so no report a host expects to be locked is made
  unlocked.
- **It fails open.** The core waits at most 2 seconds (`REPORT_TEMPLATES_TIMEOUT_MS`). A slower
  answer, or a thrown error, is logged, and the pickers show the starters and the workspace's
  templates without the host's. Making a report from a host template that's no longer listed is
  refused with "That template isn't available right now", and nothing is made.
- Only a report made from a host template remembers it (seam 2). A page added from one is copied
  like a saved page and records nothing, so pages are never locked and get no proposals.

**2. A report remembers its template, and may be locked to it.** Migration `0047` adds to
`reports`:

| Column              | Type                                                                                |
| ------------------- | ----------------------------------------------------------------------------------- |
| `template_source`   | nullable text: the plugin's name, set when the report was made from a host template |
| `template_id`       | nullable text: the host's template id                                               |
| `template_version`  | nullable integer: the template version the report follows                           |
| `locked_definition` | nullable jsonb: the definition a locked report keeps to, as the template gave it    |

- The three `template_` columns are all set or all null, and `locked_definition` only with them.
  `template_key` keeps naming a built-in starter only, so a report from a host template has it null.
- The core sets `template_source` from the `name` of the plugin whose service listed the template;
  a host never passes it. `resolveHostServices` keeps which plugin set each service (it already
  checks that no two set the same one) and the core reads the owner from there. So a plugin's name
  must not change once reports carry it: a renamed plugin no longer finds its reports, though
  their locks still hold (they're checked in the core).
- `report_versions` gains `template_version` (nullable integer), set on every entry a proposal
  writes, and `proposed_version` (nullable integer), set only on a proposal waiting beside an
  unlocked report's draft chain (seam 3).
- An index on `(workspace_id, template_source, template_id)` serves the host's lookups.
- **Locked reports.** When `locked_definition` is set, a save, publish, discard or restore is
  refused unless what it writes differs from `locked_definition` only in the report's name and its
  controls' `default` values (the starting dates, comparison and filter values). The refusal is a
  `ReportInvalidError`: "This report keeps to a locked template: only its name and its controls'
  starting values can change." The builder disables everything else, with a line saying the report
  follows a locked template. **Discard** on a locked report rebuilds the draft from
  `locked_definition` with the published version's name and starting values, by the same rule a
  proposal uses (seam 3), so it still works after the template has moved on.
- **Detach.** Owners and admins can detach a report: it clears all four columns, the report keeps
  its definition and history, and it's an ordinary report from then on. Detaching can't be undone
  from the core; making a new report from the template is the way back.
- **It fails closed.** The lock is checked against `locked_definition` in the report's own row, in
  the core, on every write. It never asks the host, so a host outage or a removed plugin never
  unlocks a report. Without a plugin no report has the columns set, and nothing changes.

**3. Reaching the reports made from a template.** A host gets no database client. Instead
`BackcastPlugin` gains an optional `start(core: CoreServices)`, called once when the web app or
the worker starts, and `CoreServices` holds:

```ts
reports: {
  listFromTemplate(workspaceId: string, templateId: string): Promise<readonly TemplateReport[]>;
  proposeDraft(workspaceId: string, proposal: {
    reportId: string;
    templateId: string;
    version: number;
    definition: unknown; // the template's new version, checked like any definition
    publish?: boolean;   // only for a locked report
  }): Promise<"proposed" | "published" | "skipped" | "detached">;
}
// TemplateReport: id, brandId, templateVersion, locked, publishedVersion
```

- The core builds a `CoreServices` for each plugin, with that plugin's name bound in, and passes
  it to that plugin's `start`. Each call runs `listReportsFromTemplate` or `proposeReportDraft` in
  `@backcast/db` through `TenantDatabase.withWorkspace`: the app role with that workspace set and
  no member, never `backcast_system`, so RLS keeps it to one workspace as it does every other read
  and write. Both filter on the bound name as `template_source`, so a plugin only reaches its own
  reports.
- `listFromTemplate` lists the workspace's reports made from that template.
- `proposeDraft` first takes the report's row `FOR UPDATE`, so proposals wait for each other and
  for a member's save, and the checks below see the last one. A proposal never conflicts itself.
- A report that isn't from that template, or was detached, answers `"detached"`, so a rollout job
  can tell it from a failure. A definition that fails `checkDefinition` is a `ReportInvalidError`.
- A version that isn't newer than both the report's `template_version` and its latest
  `proposed_version` is `"skipped"`, so a host can retry a run safely.
- The entries a proposal writes have `saved_by` null and `template_version` set, and History
  labels them "Template update" from `template_version`. An entry with `saved_by` null and no
  `template_version` is a removed member's save, labeled as such.
- **An unlocked report** keeps its draft. The proposal is an entry with `proposed_version` set,
  beside the draft chain, not in it: the draft is the report's latest entry without
  `proposed_version`, and saving, coalescing, discard and restore read that one. Pruning
  (`KEEP_DRAFT_SAVES`) never removes an entry with `proposed_version`. The proposal doesn't touch
  `reports.updated_at`, so nobody's open builder conflicts. The entry keeps the template's version
  as given, starting values too, so **Review** shows everything the template would change. The
  builder shows **Template updated,
  review changes** on its next load, while the report's latest `proposed_version` is newer than
  its `template_version`. **Review** shows that proposal. **Use it** restores it into the draft
  (an ordinary restore, by the member who chose it, to publish as usual) and sets
  `template_version` to the reviewed proposal's version. It keeps the report's own starting
  values for controls that stayed the same, as the team set them on purpose, unless the member
  chooses the template's starting values too. **Keep mine** sets it the same way and
  leaves the draft as it is. Either way a newer proposal that landed during the review still
  prompts. `publish: true` on an unlocked report is refused: the people who own the report decide
  what its readers see.
- **A locked report** takes the proposal as its draft: an ordinary draft entry (no
  `proposed_version`), so it's the draft chain's latest from then on. The draft it replaces is
  already in history (draft and publish, above), so nothing a person saved is lost. The new draft
  is the template's version with the current draft's name, and the current draft's `default` for
  each control whose id, type and (for a filter) dimension are unchanged. If that fails
  `checkDefinition`, the template's defaults are used throughout. `locked_definition` becomes the
  template's version and `template_version` moves to the proposal's. With `publish: true` the new
  draft is published as is as the next version, including a name or starting values a member
  changed since the last publish (the only changes a locked draft can hold), so readers see the
  template's change without anyone opening the builder. A report that has never been published
  stays unpublished even then: its people make the first publish. Without `publish`, it waits for
  **Publish** like any draft.
- A locked proposal sets `updated_at`, so a builder open on the report at the time gets a
  conflict that says "The template was updated" and keeps its edits on the page (draft and
  publish, Conflicts). The conflict knows it was the template from the draft entry's
  `template_version`, as History does, not from `updated_by` being null.

**Nothing changes with no plugin.** Without a `reportTemplates` service the pickers list what
they list now. No report gets the new columns, so no lock applies and no proposal arrives.
`start` is never called, and nothing but a host proposes.

### Consequences

- A host can offer a shared template library, lock reports to it and roll its changes out, all
  through plugin-api, without a core table of its own templates, a copy of the core's checks or a
  database client of its own.
- Listing fails open and locking fails closed, for the reasons above: a missing template costs
  someone a choice, while a lock that lifted on an outage would let a report drift from what its
  template promised.
- The core stores which host template a report came from, but not the template itself. A host
  that loses a template still has every report made from it, each a full definition.
- Migration `0047`'s down drops the four columns and `report_versions`' two. Locked
  reports become ordinary reports, and proposals, pending ones too, become ordinary history
  entries with no one named as saving them.

### Settled at acceptance

These points were settled on December 10, 2026, under the maintainer's delegation, and are
recorded here for review:

1. The service takes the workspace and the brand, so a host can offer templates that suit the
   brand's type, as starters do.
2. Only a whole report can be locked.
3. Detaching is for owners and admins, and is one way.
4. `publish: true` applies only to a locked report.
5. The 2-second limit on listing, and failing open there while locks fail closed.
6. The seams ship as three pull requests, each tested against a fake host service and documented
   in the plugin docs. The first (the service) needs no migration. The second ships migration
   `0047` with all its columns, `report_versions`' two included. The third (`start`
   and `CoreServices`) adds tenant isolation tests on `listReportsFromTemplate` and
   `proposeReportDraft`.

## Amended at build: roles (2026-12-26)

The maintainer narrowed what a member may do to reports, since the Member role was described as
seeing everything and changing nothing, while members could publish and delete any report:

1. **Publish** is for owners and admins. A publish is what share links, the API, MCP, the AI
   assistant and plugins read, so it's the step that reaches people outside the team. Members make
   reports (blank, from a starter or a template, or a duplicate) and edit drafts: save, discard,
   restore, reset the Dashboard's draft, and use or keep a template's new version. None of that
   changes what readers see until an owner or admin publishes. The builder hides **Publish** for a
   member and says an owner or admin publishes the draft.
2. **Delete** is for owners and admins on any report but the Dashboard. A member deletes only a
   report they made (`created_by`) that has never been published (`published_version` null): one
   no reader has seen, so no link to it exists. The delete keeps to that in its own `where` clause,
   so a published or someone else's report can't go between the check and the delete.
   `StoredReport` gains `createdBy`, and `deleteReport` an `unpublishedBy` option.
3. **Saved templates**: saving one, as well as renaming and deleting it, is for owners and admins,
   since everyone in the workspace starts from them. Members start from them.

Each check reads the role in the same transaction as the change (`inWorkspace`'s role, under
RLS), as the other owner-and-admin actions do; the page hiding a control is only a convenience.
