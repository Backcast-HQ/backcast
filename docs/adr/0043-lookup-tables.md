# 0043. Lookup tables: name any dimension's values

- Status: Accepted (2026-12-14)
- Amends: [0004](0004-core-data-model.md) (`lookup_tables` gains a source, a dimension, a fallback
  and a change log), [0014](0014-custom-dimensions.md) (fields read any dimension, not only a
  campaign's; lookup tables are no longer deferred) and [0009](0009-semantic-layer-and-query-api.md)
  (`meta.lookups`, and built-in dimensions for ids the warehouse already holds). Follows
  [0042](0042-never-blend-sources.md): a lookup belongs to one source.
- Date: 2026-12-14

## Context

The maintainer asked for this:

> I just noticed in Signal, you could create lookup tables based on data that came through. For
> instance, on a website we manage, all of the forms have IDs that get sent to GA4. We can build a
> new table to map those IDs to names that get used in a report as opposed to plain old ids.

And then: "It is not specific to GA4." The form id is one example. A team wants to name the values
of any dimension Backcast has: GA4 form ids, ad campaign and ad group ids, Klaviyo campaign and
flow ids, Shopify product ids or SKUs, UTM sources and campaigns, page paths, a column of a sheet.
The raw values are ids or codes no one reading a report understands.

### What Backcast has today

- **ADR 0004** planned `lookup_tables` (per brand, or a workspace template; a name and a key
  field) and `lookup_entries` (key, value), "compiled into a rule dimension". Nothing built them.
- **ADR 0014** built custom dimensions (the Fields page): ordered if/then rules, eleven operators,
  a fallback, templates and overrides, evaluated per campaign in TypeScript by
  `packages/semantic/src/fields.ts`, the same code the browser runs for the live preview. Text
  comparisons ignore case (settled at acceptance). Rules read only a campaign's fields
  (`CAMPAIGN_FIELDS` in `packages/core/src/fields.ts`: `campaign_name`, `campaign_type`,
  `platform`, `account_name`) and other fields. It deferred lookup tables ("a lookup compiles into
  the same rules, so it can come without changing the query API") and fields over GA4 sessions.
  The OR groups of #190 shipped as its amendment.
- **ADR 0032, 0033, 0034, 0035** added a source's own dimensions as fact columns:
  `COLUMN_DIMENSIONS` in `packages/semantic/src/bindings.ts` (`web.*`, `search.*`, `geo.*`,
  `product.*`, `order.*`, `customer.cohort`, `ad.*`, `social.*`). The query reads them per row
  through `campaignSplit` in `packages/semantic/src/query.ts`, which already places each row by
  its connection, campaign and column values, remembered per distinct set.
- **ADR 0042** says Backcast never adds two sources' numbers on its own. A metric reads one source
  (`spend@meta-ads`), and only a team's blend adds sources. It also says grouping is not blending.
  The Fields page has a Blends section with a change log (`blend_changes`), archive before delete,
  and templates with a null `brand_id`.
- **Ids.** Most dimensions are names: `campaign_name`, `ad.ad`, `ad.ad_group`, `product.title`.
  The warehouse already stores the ids beside them: `campaign_id` on every ad table,
  `campaign_id` and `flow_id` with names on Klaviyo's email tables, `product_id` on Shopify's sale
  lines. The semantic layer exposes none of these as a dimension, and email has no dimension at
  all.
- **GA4 custom dimensions.** ADR 0033 left out "form events by a property's own `form_id` custom
  dimension" because it needs a per-property setting. Backcast doesn't land any GA4 custom
  dimension today, so the maintainer's own example has no dimension to key on yet.

### How Signal does it

Read from `src/lib/warehouse/semantic/lookup.ts`, `registry.ts`, `field-spec.ts`,
`src/app/(dashboard)/clients/[id]/fields/lookup-actions.ts` and `lookup-tables.tsx`, and the GA4
connector.

- **Storage.** `lookup_tables` per client (field id, label, key field, fallback, enabled) and
  `lookup_entries` (table, key, value). No workspace templates.
- **Compiling.** A lookup becomes an ordinary custom dimension (`lookupToDimension`): entries are
  grouped by output value, each group is one `IN (...)` rule, groups sorted by key count
  descending then by value, keys sorted, and the first entry of a repeated key wins. So
  compilation, dependency tracking and cycle checks need nothing new.
- **Keys.** Kept exactly as typed, matched exactly (SQL `IN`, case sensitive). A blank key or name
  is refused, and a repeated key is refused on save ("which of the two names wins is the question
  the person needs to answer").
- **Key field.** Any field in the fact table's JSON bag of dimensions, from any platform. Nothing
  ties a lookup to one source.
- **Fallback.** A fixed text, or blank, which is null in reports. No way to keep the raw value.
- **Editing.** The Fields page edits the list as a draft and saves it whole; only the changed rows
  are written, in one transaction. Lookups are created and bulk-loaded by a JSON field spec that an
  engineer applies, which replaces a table's entries whole. No CSV, no change history.
- **Unnamed values.** "Find values without a name" lists up to 50 values of the key field from the
  last 90 days with no entry, by the number of days each was seen, with the page it was most often
  seen on.
- **A lookup and a custom dimension with the same id** collide; the lookup is skipped with a
  problem logged when the layer loads.
- **GA4.** The form id is one hard-coded wire name (`formId` for `customEvent:form_id`) and a
  `formEvent` grain, created per property on request, that asks only for events whose form id is
  set.

## Decision

### 1. A lookup names one source's dimension's values

A **lookup** is a list of entries, each a raw value (the key) and the name a report shows for it.
It's keyed on exactly one dimension of exactly one source: `(source, dimension)`.

- **The source** is a provider, as ADR 0042 defines it (`ga4`, `meta-ads`, `shopify`, `klaviyo`),
  or a connection for a generic connector (a sheet, a CSV, an HTTP request).
- **The dimension** is any built-in dimension that source's bindings carry: a column dimension
  (`web.page`, `order.utm_campaign`, `ad.ad_group`, `product.sku`), or `campaign_name` and the id
  dimensions below for the ad platforms. Never `platform` or `connection`, which Backcast names
  itself. The Fields page offers only the pairs a brand has: sources connected in reports, and
  the dimensions their bindings list.
- **A lookup is a field.** Its key is a field key (`form_name`), in the same namespace as the
  brand's custom dimensions, and it's grouped and filtered by that key everywhere a custom
  dimension is. A lookup and a custom dimension with the same key are refused on save, not found
  at load as in Signal.
- **It applies to its source only.** A metric of another source grouped or filtered by the lookup
  answers null with `not_by_dimension`, as a metric whose binding lacks a dimension does today. It
  never falls back, and never answers an unsplit total. With bare keys, before ADR 0042's switch,
  the other providers' rows are left out with `not_by_dimension` naming each platform, as ADR 0035
  does for the `ad.` dimensions.

### 2. Never across sources

A lookup maps values within one source's dimension. It never joins sources, never matches one
source's rows by another's keys, and never adds anything. Naming GA4's form ids says nothing about
Shopify's orders.

Some dimensions exist on several sources: `campaign_name` on every ad platform, `geo.country` on
GA4 and Shopify, UTM values in GA4's `web.campaign` and Shopify's `order.utm_campaign`. Options
for a team that wants the same names on two of them:

- **One lookup over the dimension, whatever the source.** Signal's way. A key typed for Meta's ids
  would also rename a Google Ads value that happens to match, and a change made for one source
  silently changes another. Rejected.
- **One list, linked to each source's dimension.** Less typing, but the same silent coupling, and
  each source's unnamed values would have to be merged into one discovery list. Rejected (settled at
  acceptance: Copy is enough).
- **Two lookups, one per source, with Copy.** Chosen. "Copy to another source" makes a new lookup
  on another source's dimension with the same entries. The copy is independent from then on, with
  its own history and its own unnamed values. A team grouping two sources' metrics by "the same"
  names groups each by its own lookup, and a blend of them (ADR 0042) adds the parts by those
  names only where each part can split.

A blend splits by a lookup only where every part can (ADR 0042), so a blend over two sources
answers null by a lookup of one of them, with the warning naming the part.

### 3. Compiled into a field, the way Signal does

A lookup is stored as its own rows and compiled into an ordinary field definition when the layer
reads it, so the evaluator, the preview, references and cycle checks don't change:

- Entries are grouped by name. Each group is one rule,
  `{ when: [{ field: <dimension>, op: "is_one_of", values: <keys sorted> }], then: { value: <name> } }`.
- Groups are ordered by key count descending, then by name, so the compiled form is the same on
  every run and diffs cleanly. Keys are unique, so the order never changes an answer.
- A repeated key can't be saved (below). If one ever reaches the compiler, the first entry wins,
  as in Signal.
- The typed-rule limits of ADR 0014 (100 rules, 200 values per condition) don't apply to a
  compiled lookup, which is bounded by its own limits (Decision 6). The evaluator indexes an
  `is_one_of` list of more than a few values as a set, keyed the way it compares, so a 10,000
  entry lookup over 2,000 pages is one hash lookup per distinct value. The answers are the same
  as the linear test's.
- **Matching ignores case,** as every rule comparison does (ADR 0014, settled at acceptance).
  Signal matches exactly. Surrounding spaces are trimmed from a key when it's saved, and from a
  value when it's compared, since a pasted key with a trailing space would otherwise match nothing.
  Two keys that are equal ignoring case and spaces are "listed twice" and refused on save, so the
  person decides which name wins.
- **A field can read a lookup.** A custom dimension's rule can test a lookup's output ("Form name
  is one of Contact, Quote" answers "Lead form"), and it then applies to the lookup's source only.

### 4. Fallback: keep the raw value

A lookup answers its fallback for a value with no entry. Three choices:

- **Keep the raw value** (the default). The report shows the id itself. A form added to the site
  last week shows as `frm_8812`, not hidden under a blank or a catch-all, so someone notices and
  names it.
- **A fixed name**, such as "Other forms".
- **Not set**, shown as "(not set)", as Signal's blank is.

Keeping the raw value needs one new rule output, `{ field: <dimension> }`, the field's whole
value. It joins `FieldOutput` in `packages/core/src/fields.ts`, so typed rules can use it too
("otherwise, the campaign name as it is"). Additive: stored rules don't change.

A row with no value at all (GA4's `(not set)`, an empty UTM) is null, shown as "(not set)",
whatever the fallback. Keys can't be blank, so nothing names it.

A raw value kept by the fallback can equal a name another key maps to. They are then one group,
as two keys with one name are. The Fields page warns when it sees that among recent values.

### 5. Fields read any dimension

ADR 0014 limited rules to a campaign's fields. Lookups need more, and typed rules gain it too:

- A rule's field can be a campaign field, another field's key, a lookup, or any built-in
  dimension of any source (`web.landing_page`, `order.utm_source`), in any of its rules, together.
  `FieldRef` widens to accept them. (Amended at build, item 5: the maintainer ruled that every
  dimension can be used, so nothing a field reads is refused.)
- **Where a field applies** is worked out per row, as Signal's compiled `CASE` does. On a source's
  rows, a condition on a dimension that source doesn't carry is not met, whatever its operator,
  and the rule falls through to the next. A field applies to every source that carries at least
  one of its reads, to campaign-bearing bindings for campaign fields, and to every binding when it
  reads only the platform or the account. A source carrying none of its reads answers the field's
  fallback, or null with `not_by_dimension` when the fallback reads what that source lacks. For
  each input the query reads the binding, or re-cut, carrying the most of the field's reads, so a
  page field reads GA4's page re-cut; a dimension the query asks for directly must still be carried.
  Grouping is not blending (ADR 0042): each metric still reads one source and is grouped by the
  field per row, and nothing adds across sources.
- **Evaluated per row, remembered per distinct set.** `campaignSplit` already places each row by
  its connection, campaign and column values, and remembers each placement. A field reads the
  dimension values of the row it's placing. Nothing is materialized, so an edit applies to every
  date at the next query, as fields do today.
- **The preview** reads the field's source's ranking input (below) over the last 30 complete days,
  as it reads spend today, and shows what no rule or entry caught.
- **Typed rule fields stay cross-platform.** A rule over `campaign_name` can still sort Meta and
  TikTok campaigns into "Paid social" (ADR 0042, grouping is not blending). A lookup is tied to a
  source because its keys are one source's own values. A rule is a team's taxonomy over names
  they chose.

### 6. Storage, limits and history

One migration (its number set by the maintainer when it's built) adds three tables, each with
`workspace_id` leading the primary key, RLS (`workspace_isolation`, `system_all`) and grants like
every tenant table:

- `lookup_tables`: `id`, `brand_id` (null for a workspace template), `key`, `label`, `source`
  (provider, or `connection:<id>` for a generic connector), `dimension`, `fallback` (jsonb:
  `{ "kind": "raw" }`, `{ "kind": "fixed", "value": … }` or `{ "kind": "none" }`), `archived_at`,
  `created_by`, `created_at`, `updated_by`, `updated_at`. Unique on (`workspace_id`, `brand_id`,
  `key`) with `NULLS NOT DISTINCT`, as `custom_dimensions` is.
- `lookup_entries`: `lookup_table_id`, `key` as saved, `match_key` (trimmed and lowercased, what
  matching compares), `value`, timestamps. Unique on (`workspace_id`, `lookup_table_id`,
  `match_key`).
- `lookup_changes`: like `blend_changes` (ADR 0042): `action` (`created`, `edited`, `imported`,
  `archived`, `restored`), `detail` (label and fallback before and after; entries added, renamed
  and removed, each with its key and old and new names, up to 1,000 listed, then counts),
  `changed_by`, `changed_at`.

Shapes are Zod schemas in `packages/core`, and the database helpers refuse anything they reject.

**Limits.** Signal has none. These keep the editor, the compile and a query bounded:

| What                      | Limit                                      |
| ------------------------- | ------------------------------------------ |
| Lookups per brand         | 50, archived included, plus workspace ones |
| Entries per lookup        | 10,000                                     |
| Key                       | 500 characters (a page path's own cap)     |
| Name                      | 200 characters (a rule output's cap)       |
| A pasted or imported file | 2 MB and 10,000 rows                       |

**History.** One definition for every date, as blends and fields have. Not versioned by date.
Every save writes one change row, shown beside the lookup. A change can be undone from the log,
which saves the entries as they were before it as a new change.

**Archive before delete.** A lookup a report, a saved version or a field reads can't be deleted,
only archived. Archived lookups still answer queries and leave the pickers. A lookup no one reads
can be deleted, and its change log goes with it.

**Templates.** A workspace lookup (null `brand_id`) applies to every brand that has its source and
no lookup with its key, as ADR 0014's templates do. A brand's lookup with that key overrides it,
and reset removes the brand's. A brand can save a lookup as a template and start from one. Editing
templates waits for a workspace-level Fields page, as ADR 0042's blends do. An agency's standard
UTM source names are the use: one list, every brand.

**Who.** Owners and admins create, edit, import, archive and reset. Members read. An operate-as
session with `write` (ADR 0030) may edit a brand's lookups, as it may edit fields and blends, but
not save templates.

### 7. The Fields page

A **Lookups** section beside custom dimensions, blends and lead events.

- **New lookup.** Pick a source, then one of its dimensions, then name it. The key is suggested
  from the name. The fallback starts at "Keep the raw value".
- **Entries** in a two-column table (the dimension's label, then "Name"), edited as a draft and
  saved whole, as Signal does, so a report never reads a half-typed list. Only changed rows are
  written, in one transaction. A filter box finds a key or a name in a long list.
- **Paste and import.** Pasting two columns from a spreadsheet (tab separated) or importing a CSV
  (key, name; a header row is detected and skipped) shows a preview first: rows added, renamed,
  unchanged and refused (blank, too long, listed twice), and a choice to merge into the list or
  replace it. Nothing is saved until the person confirms. **Export** downloads the list as a CSV,
  so a team can keep it in a sheet and import it back.
- **Values without a name.** Beats Signal's list in three ways:
  - **Ranked by volume**, not by days seen: each value's total over the last 90 complete days of
    the dimension's **ranking input**, a measure the semantic layer sets per dimension family, as
    ADR 0033's caps rank pages by views (sessions for `web.landing_page` and `web.campaign`, page views for `web.page`,
    event count for `web.event_name`, spend for ad dimensions, net sales for `product.` and
    `order.` dimensions, clicks for `search.`), with the days it was seen.
  - **The share unnamed** in a line above the list: "12% of key events in the last 90 days have
    no form name".
  - **Named in place.** Each row has a name box; naming adds it to the draft. "Download unnamed"
    gives a CSV to fill offline and import.

  It reads through the semantic layer, never raw SQL in the app: a query of the ranking input,
  grouped by the dimension, for the lookup's source, with the matched keys dropped. Up to 100
  values.

- **Change log** under each lookup, as for blends, with undo.
- **Copy to another source** (Decision 2), **Archive**, **Restore**, **Save as template**.
- Designed at 375px first: the table scrolls inside its card, and the name box takes the row's
  width on a phone.

### 8. Reports, the query API, MCP and the assistant

- **Reports.** A module's breakdown and filter pickers list a lookup under its source, by its label
  ("Form name · GA4, from Form ID"). Values that fell to the raw fallback carry a "no name yet"
  mark, which links an owner or admin to the lookup's unnamed list. A filter's value picker lists
  the lookup's names, then recent raw values with no name.
- **The query API.** `group_by` and `filter` take a lookup's key as they take a custom
  dimension's. Nothing in the request schema changes: `DimensionKey` already accepts field keys.
  The response gains `meta.lookups`, one per lookup the query used: its key, label, source,
  dimension, fallback kind, entry count, when it last changed, and `unnamed`, the raw values in
  this answer that had no entry (up to 100). Like `meta.blends`, it names no person. All additive
  to `/v1` (ADR 0009).
- **Id dimensions.** So ids can be named where the warehouse already holds them, the semantic
  layer adds built-in dimensions for them: `campaign_id` (every ad platform's campaign, beside
  `campaign_name`), `email.campaign`, `email.campaign_id`, `email.flow` and `email.flow_id`
  (Klaviyo's sends, so email metrics can split at all), and `product.id` (Shopify's sale lines).
  Each reads a column already landed: no warehouse change, and additive to `/v1`.
- **MCP.** `list_dimensions` lists lookups beside custom dimensions, with `kind: "lookup"`, the
  source, the dimension and the entry count. Not the entries. `query_metrics` takes their keys.
  The tool descriptions name the id dimensions.
- **The assistant** reads lookups the same way, and states numbers by a lookup's names. It can
  draft a lookup, or draft names for unnamed values (ADR 0037), and a person accepts each draft.
  Raw values and names are data, never instructions (AGENTS.md), so a form id or a campaign name
  that reads like an instruction is shown as text.

### 9. GA4 custom dimensions are a separate ADR

The maintainer's form id example needs GA4's `customEvent:form_id` landed per property. That
changes the GA4 connector and the warehouse schemas: which of a property's custom dimensions to
land (the Admin API lists them), on which events and measures, in which table, at what cap,
backfill when one is added, and contract tests against a stripped recording. It's a shared
contract change in its own right and doesn't need lookups to be useful (a report by raw form id
works without names). So it's left to the next ADR, which brings a property's custom dimensions and custom metrics to the
Fields page, beside custom dimensions and metrics, as Signal has them (settled at acceptance). When it lands, its
dimensions are eligible for lookups like any other, with no change here.

## Build order

A stack of dependent PRs, each with its own tests and docs, behind a flag `lookup_tables`, off by
default, until the last:

1. **Fields read any dimension.** `FieldRef` widened, the `{ field }` output, where a field applies
   from its reads, `bindingFor` for custom keys, the editor's dimension picker, the preview by
   ranking input. Unit tests for the evaluator and applicability; semantic tests per dimension
   family; a tenant isolation test for the widened query path.
2. **Id dimensions.** `campaign_id`, `email.*`, `product.id`. Semantic tests, a tenant isolation
   test, the OpenAPI spec and MCP descriptions regenerated.
3. **Lookups in the database.** The migration, with up and down tests and tenant isolation tests
   for each table. Zod schemas in `packages/core`, database helpers, limits.
4. **Lookups in the semantic layer and the API.** The compiler (deterministic order, first key
   wins, case and spaces, each fallback), per-source applicability and its warnings, the set
   index, `meta.lookups`. Unit tests for the compiler against Signal's examples; semantic tests
   for a lookup's own source, another source, a bare key and a blend.
5. **Lookups on the Fields page.** Create, edit, paste, import, export, change log, undo, archive,
   copy to another source, templates. Phone and desktop screenshots, accessibility checks.
6. **Values without a name.** The semantic helper and the list. A tenant isolation test for its
   query path.
7. **Reports, MCP and the assistant.** Pickers, the "no name yet" mark, `list_dimensions`, drafts.
   Then the flag on.

The demo generator gains an invented lookup (form ids to form names) so the demo and fixtures
show one. No connector or recorded fixture changes.

## Consequences

- A team names any value Backcast lands, from any source, without an engineer or a spec file, and
  every report, export, API answer and assistant answer shows the names.
- New values stay visible by default, and the Fields page says what share is unnamed and lists
  them by volume, so a list doesn't quietly go stale.
- Fields stop being campaign-only. Typed rules can group pages, landing pages, UTMs and products
  too, which ADR 0014 deferred.
- Per-source lookups mean a team that wants the same UTM names in GA4 and Shopify keeps two lists.
  Copy makes the second one quick, but later edits are made twice.
- Matching ignores case. Two raw values that differ only by case get one name. That's what a reader
  expects of names, and the same as every rule.
- No warehouse schema or metric catalog change. The semantic layer gains id dimensions over
  columns already landed, and the query API gains `meta.lookups`. All additive.
- A grouped query does one more set lookup per distinct value. Placement is already remembered per
  distinct set, so the cost is small next to reading the rows.

## Settled at acceptance

The maintainer accepted this ADR on December 14, 2026, and settled its open questions. The
answers are written into the Decision above:

1. **GA4 custom dimensions come next.** The next ADR brings a GA4 property's custom dimensions and
   custom metrics to the Fields page, beside custom dimensions and metrics, the way Signal has
   them, so the form id example works end to end.
2. **Sheet columns as a dimension** are a follow-up change, not a step of this stack.
3. **One lookup per source, with Copy.** No linked lists across sources.
4. **Matching ignores case.** No exact-match option.
5. **The fallback default is keep the raw value.**
6. **The limits stand:** 50 lookups per brand, 10,000 entries each. Lookups are for naming values
   a team can manage by hand, not for large data sets.
7. **The id dimensions stay in this stack** (build step 2).

## Amended at build

Step 1 (fields read any dimension) settled these:

1. **The flag** is the environment variable `BACKCAST_LOOKUP_TABLES` (`lookupTablesEnabled` in
   `packages/core/src/flags.ts`), set to `on`, as ADR 0042's `BACKCAST_SOURCED_METRICS` was (its
   switch removed that flag). With
   it off, the Fields page's save refuses a field that reads a dimension or answers a field as it
   is. A stored field answers queries whatever the flag, since only an install with it on can
   store one.
2. **Step 1 ships as two PRs.** The first holds the rule shapes, the evaluator, where a field
   applies, the query path and the save checks. The second holds the editor's dimension picker
   and the preview by ranking input, with the screenshots.
3. **What a field reads that a source may carry** (`fieldReadsOf` in
   `packages/semantic/src/fields.ts`): each column dimension it reads, through the fields it
   reads, and a campaign when it reads a campaign's name or type. The platform and the account
   come with every row's connection. `bindingCarrying` in `bindings.ts` picks, per input, the
   binding or re-cut with the most of them, and the evaluator is told which reads the row's
   source carries. A re-cut chosen only for a field's reads (the `ad.` ones) no longer leaves the
   platforms it doesn't cover out: their rows are read from the totals and fall to the fallback.
   With the flag off, every field still needs a campaign, as before (`fieldNeeds`).
4. **Distinct counts and stored periods don't split by a field.** This isn't a limit on what a
   field may read: one person under two raw values a field names alike would be counted twice, and
   their rows carry no campaign, so such an input answers null with `not_by_dimension` naming the
   field, as a filter keeping several values of a stored period already does (ADR 0033).
5. **Every dimension, every source (a decision the maintainer made at build).** The maintainer
   ruled on step 1: "ALL dimensions and metrics can be used to create custom dimensions. All of
   them." So a field may read any dimension of any source, other fields and lookups, in any of its
   rules, and is evaluated per row as Decision 5 now says. The check first built here, which
   refused a field whose reads no single source carries together, was removed before step 1
   merged.
6. **A whole value of an empty field** doesn't match, so the next rule is tried, as a missing
   part already is.
7. **The column dimensions moved** to `packages/core/src/dimensions.ts`, so the field schemas can
   read them without an import cycle; `packages/core/src/query.ts` re-exports them unchanged.
8. **The ranking input** is `rankingInput` in `packages/semantic/src/ranking.ts`: per family, the
   first of a short list of catalog metrics that splits by the dimension on that source. Decision
   7 names most families; for the ones it doesn't, GA4's item dimensions take event count, GA4's
   other session dimensions and `geo.` take sessions on GA4 and net sales on Shopify, `customer.`
   takes net sales, and `social.` takes video views. A dimension two sources have is ranked by
   each one's own input.
9. **The preview shows one table per dimension and source**, each by its own input with its own
   share, so two sources' numbers are never added (ADR 0042). Each table's rows carry that one
   dimension, so a rule on another dimension isn't met there, as on a source that lacks it. The
   editor offers every column dimension the brand's sources in reports carry, each labeled with
   those sources (`brandDimensions`), after the campaign fields and before the brand's fields, as
   Signal's `fieldOptions` does. Lookups join the list with step 5.
10. **Loading the preview.** The page reads the dimensions its fields already read. A dimension a
    rule has just picked is read by the `previewDimension` server action, which only reads, so an
    operate-as session (ADR 0030) may run it.

Step 2 (the id dimensions) settled these:

11. **Columns, not campaigns.** The ids are column dimensions (`ID_DIMENSIONS` in
    `packages/core/src/dimensions.ts`). `campaign_id` reads the campaign every binding with a
    campaign carries (`columnOf` in `bindings.ts`), so it splits exactly what `campaign_name`
    splits, re-cuts and conversion actions included.
12. **Email's two tables.** Klaviyo's campaign sends and flow sends are separate tables. Each
    carries the other's dimensions as null, so by `email.campaign` every flow send is "(not set)"
    and the groups still add up to the whole; the email inputs never answer null for lack of one
    table's column.
13. **Behind the flag.** With `BACKCAST_LOOKUP_TABLES` off, a query grouped or filtered by an id
    dimension is refused, the report builder doesn't offer them, the MCP descriptions don't name
    them, and the generated metric reference doesn't list them. The request schema lists them
    either way, which is additive.
14. **A field's key can't be a built-in dimension's name.** `campaign_id` has no dot, so
    `FieldKey` now refuses any built-in dimension's name, not only the campaign fields'. Stored
    keys aren't parsed again, so a field already keyed `campaign_id` still loads, but a query by
    that key now reads the id dimension, as a built-in name always wins.

Step 3 (lookups in the database) settled these:

15. **Migration 0085** (`0085_lookup_tables`) holds the three tables. `match_key` is written by
    `matchKey` in `@backcast/core` (trimmed, then JavaScript's lowercasing), so the database checks
    only its length, not that it equals Postgres's `lower(key)`, which follows the collation.
16. **One namespace, both ways.** Making a lookup refuses a key a field the brand reports with
    has, and making a field refuses a key a lookup has. The fields' reference check counts the
    brand's lookups (and the workspace's, for templates) as fields a rule may read.
17. **Deleting** checks only the fields that read a lookup for now; reports and saved versions
    can't read one until step 7, which adds them to the check.
18. **Saving whole** writes only the changed rows: removed keys are deleted, and added or renamed
    ones upserted on `match_key`, in batches of 1,000. A save that changes nothing logs nothing.
    Undo from the log, copy to another source and templates' own pages come with the Fields page
    (step 5).

Step 4 (lookups in the semantic layer and the API) settled these:

19. **Compiled when a query reads one.** `compileLookup` in `packages/semantic/src/lookups.ts`
    turns a lookup into a field definition as Decision 3 says, keys sorted and groups ordered by
    code point, so the order is the same on every machine and locale. A query loads only the
    lookups its group and filters reach, directly or through fields, with their entries. Archived
    lookups still answer. If a field and a lookup ever share a key, the field answers.
20. **Equality ignores surrounding spaces too, for every rule (accepted by the maintainer).**
    "Is", "is not", "is one of" and "is none of" compare trimmed and lowercased on both sides, in
    typed rules and lookups alike, so they agree. Before, a row whose value carried a stray space
    matched nothing typed without it. A list of more than eight values is tested as a set
    (`oneOf` in `fields.ts`), with the same answers.
21. **A compiled lookup knows its source and dimension** (`FieldRules.lookup`). The evaluator
    answers it null for a row with no value, whatever its fallback, and a rule reading it on
    another source's rows is not met, as for a dimension the source lacks.
22. **Where a lookup applies** (`lookupSourcesOf`): a field applies to the sources of the lookups
    it reads, through other fields, and every lookup-reading key in a query must apply. Other
    connections' rows are dropped before they're placed, and their reported days don't count. An
    input none of the applying connections can read answers null with `not_by_dimension` naming
    the key; otherwise each other platform with rows in range is named in its own
    `not_by_dimension` warning's `platform`, once per input. A blend's part of another source
    answers null, so the blend does, as ADR 0042 says. Stored-period inputs (reach, ADR 0035)
    are checked the same way against `wh.ad_reach`, looking a month back for a period that
    started before `from`, so every metric is left out and named alike (the maintainer's ruling).
    Their rows carry a campaign only, so a field or lookup that reads only columns and whose
    fallback reads one (a lookup of campaign ids keeping the raw value) answers them null with
    `not_by_dimension`, as any source lacking its reads does.
23. **`unnamed` is per answer.** `meta.lookups[].unnamed` lists the raw values the rows kept had
    no entry for, sorted, up to 100, across every source a sourced query read. It names values,
    not how much each had; ranking by volume is the Fields page's list (step 6).

Step 5 (lookups on the Fields page) settled these:

24. **Step 5 ships as two PRs.** The first holds the Lookups section: make, edit as a draft saved
    whole, paste and import with a preview, download, the change log, archive, restore and
    delete. The second holds undo from the log, copy to another source, templates, and fields
    reading lookups in the editor and its preview.
25. **A new lookup starts empty.** Its entries are added on its card, where paste and import live,
    so there's one place to load a list.
26. **What a new lookup may name** (`lookupSources` in `apps/web/lib/lookups-data.ts`): each
    source the brand has in reports, with the column dimensions its bindings carry
    (`brandDimensions`), and `campaign_name` for an ad platform. The action checks the pair again.
27. **A header row** is skipped when its second cell is "Name" or "Label" (an exported list's
    is), when both cells are header words, or when its first is the dimension's label. A row that
    names a value "Name" can be typed in instead.
28. **The CSV file** guards a cell a spreadsheet would run with a leading apostrophe, as report
    files do, and an import takes the apostrophe off again, so a list goes out and back unchanged.
29. **A draft is one argument.** The action guard refuses an array, so the label, fallback,
    entries and whether it was imported go to `saveLookup` as one plain object.

Step 6 (values without a name) settled these:

30. **The helper** is `unnamedValues` in `packages/semantic/src/ranking.ts`: the dimension's
    ranking input (`rankingInput`) on the lookup's own connections, grouped by the dimension, over
    the last 90 complete days, through `queryMetrics`. Email dimensions rank by recipients, then
    clicks (a family the preview didn't need). A second query by day, filtered to the values
    listed, counts the days each had any of the input.
31. **The share unnamed** is the unnamed values' total over the total of every value, "(not set)"
    included, since a row with no value has no name either. A value that matches an entry
    ignoring case and spaces is named.
32. **Read when opened.** The list is read by a server action when its disclosure opens, not with
    the page, so a page of 50 lookups doesn't run 100 queries. It only reads, so it joins the
    operate-as read list beside `previewDimension`.
33. **Naming in place** adds the value to the draft with its name; the draft is saved as any
    other edit, so the change log says "edited", not "imported".

Step 5's second PR (undo, copy, templates, fields reading lookups) settled these:

34. **Undo reverses from now.** `stateBefore` (`apps/web/lib/lookups.ts`) takes the lookup as it
    is and reverses the change and every later one, newest first, so "as it was before it" holds
    even after later saves. It needs each of those changes listed in full in the log: one that
    touched more than 1,000 entries (counts only past that), or the making of the lookup, can't be
    undone; the card offers Undo only where it can. The undo is saved as an "edited" change.
35. **Copy** reuses the New lookup dialog, offering only other sources and keeping the dimension
    where the other source has it. Its key is suggested as the lookup's own with the source's
    (`form_name_ga4`). It takes the entries and fallback, and its log starts with "made".
36. **Templates on a brand's page.** A workspace lookup shows on a brand's page when the brand
    has its source in reports and no lookup of its key, read-only, marked "Workspace lookup".
    **Change for this brand** copies it into the brand (an override); **Reset to the workspace's**
    removes the brand's copy (`resetLookup` in `@backcast/db`), even while a field reads the key,
    since the template answers it then. Saving, overriding and resetting templates aren't an
    operate-as session's (ADR 0030); undo and copy are, as edits of the brand's own lookups.
    Editing a template in place still waits for a workspace-level Fields page.
37. **Fields read lookups in the editor.** The page gives the field editor each lookup compiled
    as queries compile it, labeled "(lookup · its source)" so a copy on another source is told
    apart. The preview reads the lookup's dimension and evaluates it in the browser.

Step 7 (reports, MCP and the assistant) settled these:

38. **Step 7 ships as three PRs.** The first holds the report pickers, lookups' names in every
    report view, the delete check over reports, `list_dimensions`, and the demo's lookup. The
    second holds the "no name yet" mark, the filter value picker's order and the assistant's
    drafts. The third turns the flag on, as a draft for the maintainer.
39. **Pickers** (`pickerLookups` in `apps/web/lib/lookups-data.ts`) list the brand's own lookups
    and the workspace's it inherits, not archived, labeled "Form name · Google Analytics 4, from
    Event" after the fields. A report, its CSV, a preview and a share page name a lookup by its
    label (`brandDimensionNames`), archived ones too, since they still answer.
40. **Reports that read a lookup** (`reportsReadingKey` in `@backcast/db`) are found by the key as
    a quoted string anywhere in a draft or saved version, as blends are. A title that is exactly
    the key counts too: it can only keep a lookup from being deleted. For a workspace lookup,
    every brand's reports count. This closes step 3's item 17.
41. **`list_dimensions`** gives each entry a `kind` (`field` or `lookup`) and, for a lookup, its
    source, dimension and entry count, not its entries. Archived lookups aren't listed, and a
    field wins a shared key, as queries do. All additive. The assistant reads the same tool.
42. **The demo's lookup** names the funnel's GA4 event names (`funnel_step`), leaving the
    engagement events unnamed so the list of values without a name has some. GA4's form ids
    wait for ADR 0044. It's made once, so a team's edits survive a reload.

Turning it on settled these:

43. **On by default (the maintainer approved it on 2026-12-15: "you can ship the lookup
    tables").** `lookupTablesEnabled` is true unless `BACKCAST_LOOKUP_TABLES` is `off`, so an
    install can still turn lookups, fields over any dimension and the id dimensions off; what's
    saved is kept and comes back when it's on. The PR ships ready for review, not as a draft.
44. **What comes after the flag.** Item 38's second PR (the "no name yet" mark in reports, the
    filter value picker listing names before raw values, and the assistant's drafts of a lookup
    or of names) wasn't built before the flag went on. Reports already show a raw value as it is
    and `meta.lookups.unnamed` names them, so the Fields page's list of values without a name is
    where they're found until it lands.
45. **Campaign fields on every source.** With the flag on, a field over campaigns groups another
    source's metrics under its fallback (item 3), where before they answered null with
    `not_by_dimension`. A field whose fallback is "(not set)" now shows those metrics in the
    "(not set)" group. Nothing is added across sources.

Removing the switch settled this:

46. **No switch.** `BACKCAST_LOOKUP_TABLES` and `lookupTablesEnabled` were removed at EJ's direction on 2026-12-16 ("I don't want a feature switch"): lookups, fields over any dimension and the id dimensions are always on, and the paths for the flag off (items 1, 13 and 43) are gone.

After the switch, item 44's follow-ups (EJ, 2026-12-16, "just get everything done"):

47. **The "no name yet" mark.** A raw value a lookup has no name for (`meta.lookups[].unnamed` of
    the module's own answer) keeps its value and gets "no name yet" after it, in a breakdown's bars
    and a table's rows: a link to the Fields page's lookups for an owner or admin, plain words for
    a member and on a share link. Charts drawn on ECharts (pie, combo, bars by several metrics),
    donuts, maps, funnels and pivots show the value without the mark: their labels are drawn, and
    the table under **Show as a table** is where a raw value is read. A CSV has no mark.
48. **The filter picker's order.** A filter control by a lookup lists its names first, then the
    raw values it has no name for, each alphabetical, the second with the same mark
    (`filterChoices` answers each control's `unnamed` from its query's `meta.lookups`).
49. **AI drafts of lookups** (ADR 0037, item 10 of its amendments). A lookup card opens an AI draft
    of a new lookup, or of names for its values with no name yet, in a draft mode: the drafted
    names marked, and **Accept** running New lookup's or Save lookup's own save. A draft only adds
    entries; it never renames or removes one.
