# 0014. Custom dimensions: rules over campaigns, bound into the query API

- Status: Accepted
- Amends: [0004](0004-core-data-model.md): `custom_dimensions` has no stored `overridden` flag;
  a brand's field overrides the workspace template of the same key, and reset removes it.
- Amends: [0009](0009-semantic-layer-and-query-api.md): the query API can group or filter
  campaign-level metrics by one custom dimension.
- Date: 2026-12-09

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

- A rule's conditions are ANDed. Each tests one field with one of eleven operators: is, is not,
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
  rule restates all history at once, because nothing is materialised.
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
