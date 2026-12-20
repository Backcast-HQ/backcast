# 0014. Custom dimensions: rules over campaigns, bound into the query API

- Status: Accepted
- Amends: [0004](0004-core-data-model.md): `custom_dimensions` has no stored `overridden` flag;
  a brand's field overrides the workspace template of the same key, and reset removes it.
- Amends: [0009](0009-semantic-layer-and-query-api.md): the query API can group or filter
  campaign-level metrics by one custom dimension.
- Date: 2026-12-09
- Amended below (2026-12-11): a rule matches when all or any of its conditions do, and can hold
  groups of conditions.

## Context

ADR 0004 planned `custom_dimensions` per brand with workspace templates, but nothing built them.
Agencies report spend by their own buckets (channel, funnel stage, product line) read out of
campaign names, and today Backcast can only show totals. Leads (ADR 0013) are set in a settings
box with a comma-separated field, away from anything that looks like a field definition.

The earlier in-house tool has a per-client Fields section that works: ordered if/then rules with
eleven plain-language operators (regex last, marked advanced), a fallback, a "resolves to"
preview of the last 30 days, which fields read which, enable and disable, an "edited here" flag
with reset to the shared default, and copy from another client. It compiles rules to a SQL `CASE`
over a JSON bag of row dimensions, so rules reach any fact, but its preview only shows after a
save, and a bad pattern fails as a database error on someone's dashboard.

## Decision

**Table.** `custom_dimensions` (migration 0026): `workspace_id`, `id`, `brand_id` (null for a
workspace template), `key`, `label`, `rules` (jsonb), `fallback` (jsonb, nullable), `enabled`,
timestamps. Unique on (`workspace_id`, `brand_id`, `key`) with `NULLS NOT DISTINCT`. The rule
shape is a Zod schema in `packages/core`; the database helpers refuse anything it rejects.

**Rules.** A field is an ordered list of rules; the first that matches wins, and the fallback
answers when none does (no fallback: the value is empty, shown as "(not set)").

- A rule's conditions are ANDed (amended below: or ORed, with groups). Each tests one field with one of eleven operators: is, is not,
  is one of, is none of, contains, starts with, ends with, is empty, is set, has at least N parts
  (split on a delimiter), and matches pattern (advanced). Text comparisons ignore case. "Is not"
  and "is none of" match an empty field.
- A rule answers with a value, or with part N of a field split on a delimiter, trimmed. A part
  that doesn't exist doesn't match, so the next rule is tried.
- The fields a rule reads are a campaign's: `campaign_name`, `campaign_type`, `platform` and
  `account_name`, or another custom dimension of the same brand. A reference cycle is refused on
  save, as is a reference to a missing field. A field another enabled field reads can't be
  disabled or removed until that one stops reading it.
- A pattern is an RE2 regular expression, matched ignoring case, up to 200 characters. It is
  checked when typed and again on save, so a broken one never reaches a report. RE2 (through
  `re2js`, plain JavaScript that runs in the browser too) matches in time linear in the text, so
  no pattern can stall the server, which a backtracking engine allows with patterns as short as
  `(a|a)*$`. The cost is no back-references or look-arounds, which campaign names don't need.
  RE2's time also grows with the compiled pattern, so repeat counts go up to 100, a pattern
  compiles to at most 1000 steps, and it reads the first 255 characters of a value.

**Evaluated per campaign, in TypeScript.** A campaign-level field depends only on the campaign,
not the day, so the semantic layer evaluates rules once per campaign (`wh.ad_campaigns` joined to
its connection) and maps each fact row through its campaign. A brand has hundreds or thousands of
campaigns, not millions. The same evaluator runs in the browser, so the Fields page previews what
a field resolves to as it's edited, from the same code the reports use. No text a person typed
ever becomes SQL.

**Templates and overrides.** A workspace template (null `brand_id`) applies to every brand that
has no field of the same key. A brand's field with a template's key overrides it, shown as
"Overrides the workspace default", and reset deletes the brand's field so the template applies
again. Nothing reseeds templates from code, so the stored `overridden` flag ADR 0004 planned to
protect edits from a reseed isn't needed. Copy from another brand copies that brand's own fields
(not the templates it inherits); a key the brand already has is skipped unless asked to replace.

**Bound into the query.** `queryMetrics` and `POST /v1/query` take an optional `group_by` (one
custom dimension key) and `filter` (`{ dimension, values }`, values may include null for "(not
set)"). Both are additive (ADR 0009).

- Only inputs bound to a table with a campaign id can be split: today `ad_campaign_daily`, so
  spend, impressions, clicks and the rates built from them (CTR, CPC, CPM). A metric with an
  input that can't be split answers null with a `not_by_dimension` warning, never an unsplit
  total.
- Inputs are summed per group per day, converted per row as before, and the catalog aggregates
  each group: rates stay a ratio of sums within the group.
- Grouped rows carry `dimensions: { <key>: value | null }`, one row per period per group, groups
  in order of their value with "(not set)" last. With `compare`, both sides list the union of
  their groups, so `compare_rows[i]` still matches `rows[i]`.
- Only enabled fields can be grouped or filtered by. An unknown or disabled key is an invalid
  request.
- The Fields page's preview reads the same per-campaign spend and clicks for the last 30 complete
  days, and shows the spend no rule caught.

**Leads move under Fields.** The brand's Fields page has a **Lead events** section: the GA4 key
event picker from ADR 0013, and add-a-row chips for names GA4 hasn't reported yet, each checked as
a GA4 event name. Storage stays `brands.lead_events`; Settings links to it. Leads are a metric's
filter, not a campaign grouping, so they are not a custom dimension.

**Who.** Owners and admins create, edit, enable, copy and reset; members read.

## Consequences

- An agency can report spend, CTR and CPC by its own channel or product buckets, and a fix to a
  rule restates all history at once, because nothing is materialized.
- Fields read campaign attributes only. Splitting sessions, key events or email by a custom field
  needs those facts to carry a campaign or a source the rules can read; that is later work.
- A query that groups by a field reads every campaign row of the range once more than an ungrouped
  one, plus the brand's campaign list. That is cheap at campaign grain.

## Deferred

- Custom metrics (formulas over catalog metrics) and lookup tables (ADR 0004). A lookup compiles
  into the same rules, so it can come without changing the query API.
- Fields over GA4 sessions (source, medium, campaign) and Klaviyo campaigns and flows.
- Grouping by more than one field, and by built-in fields (platform, campaign) without a rule.
- Custom fields in targets and in the report page.

## Settled at acceptance

A maintainer accepted this ADR on December 9, 2026.

- "Is" and "is one of" ignore case, like every other text comparison here, to match the
  plain-language reading. The earlier tool's were exact. That is decided and stays as built.

## Amendment: any, all, and groups of conditions (2026-12-11)

- Status: Proposed

### Context

A rule's conditions were always ANDed, as in the earlier in-house tool, so "Meta Ads or TikTok
Ads" took two rules with the same answer, and "Google Ads, and brand or search in the name" took
two rules that each repeated the platform test. Issue #185 asked for OR.

### Decision

- A rule takes an optional `match`: `"all"` (the default, and what a rule saved without one
  means) or `"any"`. The editor writes `match` only for `"any"`, so stored rules don't change.
- A rule's `when` list may hold a group, `{ "op": "all" | "any", "when": [conditions] }`, beside
  its conditions. A group combines its own conditions its own way, holds one to ten of them, and
  never holds another group. Two levels cover "A and (B or C)" and "A or (B and C)", which is what
  campaign taxonomies need, and keep the editor readable on a phone. `op` names the group's
  combination so the schema stays one discriminated union on `op`, and a problem inside a group
  keeps a path the editor can put under the control.
- An empty `when` holds for every campaign, with `match` either way.
- The same evaluator still runs in the semantic layer and the browser, so the preview, reports
  and the API agree. Nothing is stored differently: `rules` stays jsonb, checked by the Zod schema
  in `packages/core`, so no migration.

## Amended at build: tabs, and lead events on Conversions (2026-12-19)

- The Fields page is tabbed, one link per section: **Fields** (the page's own address),
  **Lookups** (`?tab=lookups`), **Custom metrics** (`?tab=metrics`) and **From your sources**
  (`?tab=sources`). The server loads only what the open tab shows. An AI draft (`?draft=`) opens
  on its kind's tab whatever `tab` says.
- **Leads move to Conversions** (superseding "Leads move under Fields" above). The Lead events
  picker is the **Lead events from Google Analytics** card in the Leads half of the brand's
  Conversions page, beside Google Ads leads, and shows there with no ad accounts too. Storage is
  unchanged (`brands.lead_events`). The brand's halves (online sales, leads) are added and removed
  there too, and Settings keeps only how the brand looks: name, theme and logo.
