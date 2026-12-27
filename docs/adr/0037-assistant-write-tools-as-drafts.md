# 0037. The assistant's write tools return drafts

- Status: Accepted (2026-12-14)
- Extends: [0024](0024-ai-assistant.md) (Drafts and acceptance: how write tools work, as that ADR
  promised) and [0021](0021-mcp-server.md) (new read tools, and draft tools behind a key scope).
- Date: 2026-12-13

## Context

The assistant answers questions. It has the eight read tools of ADR 0021 and `compute`, and
nothing it does changes data. The maintainer wants more from it: analyze a brand's data, then make
the things a team makes by hand after that analysis. That means reports, a tab or module of one,
report templates, custom fields and their rules, and targets. It should also audit a brand's
fields, which today only a careful person does.

ADR 0024 settled the shape of this: each write tool returns a draft, a person reviews and accepts
it in the app's own form, and the record keeps the model that made it. This ADR decides what a
draft is, which tools make one, what they may never do, and how MCP clients reach them.

What a draft can become is already well defined:

- **Reports** (ADR 0019): a versioned definition checked by `checkDefinition` in
  `packages/reporting`. It has a draft and published versions (migration 0044), and every save goes
  to history. Saved templates live in `report_templates` (migration 0046). Any member can make and
  edit reports and save templates; owners and admins edit and delete templates. Reports made from
  a locked host template keep to `locked_definition` (migration 0047). Host templates, locks and
  pushed updates are PRO, through `packages/plugin-api`.
- **Fields** (ADR 0014 and its amendment for any, all and groups): ordered rules over a campaign's
  attributes, checked by `FieldDefinition` and `referenceProblem` in `packages/core`. The same
  evaluator runs in the browser for the Fields page's preview. Only owners and admins change fields.
- **Targets** (ADR 0011, 0012): any member adds one to an engagement or effort. A target is
  `internal` by default, and sharing one is an explicit change with its own confirmation, never a
  side effect.

### What Signal does

Signal has no AI features: nothing in it calls a model, and it has no MCP server. Its report
builder's "suggested fields" is a fixed sort order. What it does have is checks of a brand's
fields, without AI, which set the floor for the audit here:

- Each field's values with their cost and sessions, and the spend no value caught ("stranded
  cost"), on the field's card.
- A script that runs a brand's rules against its real campaigns to find rules that match nothing.
  It runs from the command line, not in the app.
- Spec checks on save (duplicate ids, a field shadowing a built-in dimension, rules that don't
  compile), and which fields depend on each field.
- It doesn't find near-duplicate values, overlapping rules or unused fields.

Its reports keep a draft, numbered published versions and snapshots, and record who published.
Nothing marks a change as made by AI, because nothing is.

### What Backcast does

Backcast has the Fields page's preview (values, spend and the spend no rule caught, for the last
30 complete days), the reference checks of ADR 0014, and reports with draft, publish and history.
It has no audit of a brand's fields, and the assistant can't read fields' rules, campaigns or saved
reports. This ADR adds the audit to the Fields page and the assistant alike, and drafts on top of
the editors that exist.

## Decision

### Read tools to add

Each is a read tool like ADR 0021's: a Zod input and output in `packages/core`, one function shared
by the assistant and MCP, run as the reader under RLS, scoped to the reader's brands. All are
additive to MCP's tool list.

| Tool                    | Answers                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_fields`           | The brand's fields, enabled or not, each with its rules, fallback, whether it overrides a workspace field, and what reads it (other fields, reports, templates).                              |
| `list_campaigns`        | The brand's campaigns with their campaign fields (name, type, platform, account), each field's value for them, and spend and clicks over a range. Paged.                                      |
| `field_coverage`        | For one field, or a field definition passed in (to test a draft before making it): each value with its campaigns, spend and clicks, which rule caught each campaign, and what no rule caught. |
| `audit_fields`          | The brand's field audit, below.                                                                                                                                                               |
| `list_reports`          | The brand's published reports: name, version, tabs, and each module's type, metrics and breakdown. A report never published isn't listed (ADR 0019).                                          |
| `get_report`            | One published report's latest definition.                                                                                                                                                     |
| `list_report_templates` | The templates the brand's picker offers: starters, the workspace's saved templates, and host templates, each with its source, kind, purpose and whether it's locked.                          |

`field_coverage` reads what the Fields page's preview reads, so the assistant and the page agree.
Campaign names and field values are data and reach the model inside `<backcast-data>`, as every
result does (ADR 0024).

### The field audit

The audit is plain code, not the model: one function in `packages/semantic` beside the evaluator,
over the brand's fields and its campaigns with rows in the last 90 complete days. The Fields page
shows it as an **Audit** section, for every member, with or without AI settings. `audit_fields`
returns the same findings, and the assistant explains them and offers drafts that fix them.

| Finding                  | What it means                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Not caught               | Campaigns no rule catches, falling to the fallback or "(not set)", with their spend. Signal's stranded cost.                                        |
| Matches nothing          | A rule no campaign meets.                                                                                                                           |
| Never wins               | A rule whose campaigns all meet an earlier rule first, so it never answers. Signal doesn't find this.                                               |
| Overlaps                 | Two rules that both match some campaigns with different answers, where order decides. Listed with the campaigns, as a warning, not an error.        |
| Values that nearly match | Answers that differ only in case, spacing or punctuation ("Paid Social", "paid social", "Paid-Social"), or by one letter in a word of five or more. |
| Unused                   | A field that no report, template, filter control or other field reads, or that's disabled.                                                          |
| Same as the workspace's  | A brand field that overrides a workspace field with the same rules.                                                                                 |

The window and the near-match test are tuned in code, and the docs list them. The audit reads
campaigns, not efforts: fields are rules over campaigns (ADR 0014), and an effort's campaigns are
its links. Every finding names its rule by position and its campaigns by name, so the editor can
jump to it.

### Draft tools

| Tool                    | Drafts                                                                                              | Who can           |
| ----------------------- | --------------------------------------------------------------------------------------------------- | ----------------- |
| `draft_report`          | A new report: a name and a definition, or a starter or template to start from with changes.         | Any member        |
| `draft_report_change`   | On an existing report: add a tab, add modules to a tab, or replace one module by id (its text too). | Any member        |
| `draft_report_template` | A new workspace template: a page or a whole report, with a name and "What it's for".                | Any member        |
| `draft_field`           | A new field of the brand: key, label, rules and fallback.                                           | Owners and admins |
| `draft_field_change`    | New rules, fallback or label for one of the brand's fields, such as the fix for an audit finding.   | Owners and admins |
| `draft_target`          | A target on one of the brand's engagements or efforts: metric, rule, period, value and first day.   | Any member        |

A draft change never removes a tab, module, rule or field. It adds or replaces, and a person removes
in the editor. Draft tools are offered to the model only when the person could do the same thing in
the editor, so a member's assistant has no field tools to try.

### What the assistant never does

- Delete, archive or remove anything.
- Publish a report. Accepting puts it in the report's draft; publishing stays a separate click.
- Share anything: no target made shared, no share link, no report sent anywhere.
- Change members, roles, API keys, AI settings, connections or their credentials, conversion and
  lead choices, or the brand's settings.
- Change a workspace field (the template every brand inherits), since that reaches other brands.
  It can draft a brand field that overrides one.
- Accept, edit or discard a draft itself.
- Read or draft for any brand other than the one it's on.

### What a draft is

**Storage.** A new tenant table, `ai_drafts`, in a migration the maintainer numbers:

| Column                                    | Holds                                                                                     |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `workspace_id`, `id`                      | The primary key, as on every tenant table.                                                |
| `brand_id`                                | The brand, by composite foreign key; deleted with the brand.                              |
| `created_by`                              | The person it was drafted for, by foreign key to `memberships`; deleted when they leave.  |
| `source`                                  | `assistant` or `mcp`, with `conversation_id` (set null when deleted) or `api_key_id`.     |
| `kind`                                    | One of the six tools above.                                                               |
| `subject_id`, `subject_seen`              | For a change, the report or field it changes and the `updated_at` it was drafted against. |
| `payload`                                 | The draft, as `jsonb`, in the kind's schema.                                              |
| `summary`                                 | The model's one line on what it does and why, as plain text.                              |
| `checks`                                  | The number check's flags on the draft's text, below.                                      |
| `provider`, `model`, `prompt_version`     | What made it.                                                                             |
| `status`                                  | `open`, `accepted`, `discarded` or `expired`.                                             |
| `edited`                                  | Whether the person changed it before accepting.                                           |
| `resolved_by`, `resolved_at`, `result_id` | Who accepted or discarded it, when, and what accepting made.                              |
| `created_at`, `expires_at`                | `expires_at` is 14 days after `created_at`.                                               |

- **RLS.** The workspace policies every tenant table has, `system_all` (ADR 0018), and a person
  policy like the conversations' (ADR 0024): an open, discarded or expired draft is visible only
  to its `created_by`. An accepted one is visible to the workspace, because it's the record of how
  a report, field or target came to be. A tenant isolation test pins both.
- **Lifetime.** An open draft expires after 14 days. A daily job marks it expired, and deletes
  expired and discarded drafts 30 days later. Accepted rows stay as long as their brand does.
- The database helpers parse `payload` with the kind's schema before they write it, as they do a
  report definition, so a format change needs no migration.

**Validation, twice.** When the tool runs:

1. The input parses with the schema the editor saves with: `checkDefinition` for reports and
   templates (and the lock rule for a report made from a locked template), `FieldDefinition`,
   `FieldKey` and `referenceProblem` for fields, and the target form's schema for targets.
2. Every id is looked up as the person, under RLS, on the brand: the report, field, engagement or
   effort must be the brand's, a metric must be in the catalog or the brand's custom metrics, and a
   field key must not collide. A change records the subject's `updated_at`.
3. The role check the editor's action makes runs here too.

A problem goes back to the model in the editor's own words, so it can fix and try again within the
turn's eight tool calls. Nothing is stored until the draft passes. When the person accepts, the
editor's own save action runs on what they accept, with every check again. Nothing trusts the
stored payload.

**Opening it in the editor.** The tool's result gives the draft's id, and the chat shows a card:
the kind, the name, the summary, any number flags, and **Open** and **Discard**. **Open** goes to
the real editor with `?draft=<id>`:

- **Report or change:** the report builder, on the draft's definition, with a banner: "AI draft by
  _model_. Change anything, then Accept or Discard." A change shows what it adds or replaces in the
  report's current draft. Edits save to the draft row, so leaving the page loses nothing. **Accept**
  makes the report as an unpublished draft, or saves into the report's draft as one ordinary save,
  so the person's earlier draft stays in history.
- **Template:** the Save as a template dialog, filled in.
- **Field or change:** the field editor, filled in, with its live preview and, for a change, the
  rules before and after. **Accept** is the editor's Save.
- **Target:** the target form, filled in, with the metric's actual value over the last complete
  period beside the proposed one. Visibility is always internal in the draft. The person can tick
  "Shared" in the form, with its usual confirmation (ADR 0011).

If the subject changed after the draft was made (`updated_at` moved), the editor says so and shows
the draft against the current version. It never overwrites someone's save silently. Accepting a
draft on a report that has since been locked, or a field that has since been removed, is refused
with the editor's message.

**Labels and the record.**

- Until accepted, a draft is labeled **AI draft** with the model's name everywhere it shows: the
  card, the editor's banner, and the person's list of open drafts in the assistant.
- On acceptance the row records who accepted, when, whether they edited it, and the provider,
  model and prompt version. The report's history entry for that save gains a nullable
  `ai_draft_id` (same migration) and reads "From an AI draft, accepted by _person_". A field or
  target shows "Started from an AI draft" in its editor, linking to the row.
- Once accepted, the words are the person's. A shared view, an export or anything a PRO plugin
  renders shows no AI label.

### Permissions

A draft can do only what its person can do. The tools run as the person, the same checks run at
draft and at accept time, and a draft whose person lost the role (or left) can't be accepted.

- **Targets.** The assistant drafts internal targets only. Making one shared is the person's
  explicit act in the form. A reader that sees shared targets only, such as a brand-scoped PRO
  role, gets whatever the target form allows that role.
- **Read-only workspaces** (ADR 0017): draft tools aren't offered, since nothing could accept the
  draft, and accepting an older one is refused with the host's message. The read tools stay.
- **Operate as** (ADR 0030): accepting goes through the editor's actions, so it follows their
  rule for a host-started session.

### MCP

The new read tools join MCP for every key, under the scopes ADR 0021 already applies.

The draft tools are exposed too, because an outside assistant (Claude, a desktop client) is where
many people will do this work. They're behind a new key setting, **Can draft**, off by default and
set when the key is made (a column on `api_keys` in the same migration):

- A draft needs a person to accept it, so only a key whose `created_by` member is still in the
  workspace can draft. The draft belongs to that member and passes their role checks, at draft and
  accept time. A brand-scoped key drafts only on its brand.
- The tools are marked not read only and not destructive. The result gives the draft's address in
  the app, which the client shows. Nothing is accepted over MCP.
- The model behind an MCP client isn't known. The row records `source = mcp`, the key, and the
  client's name as it reported it, labeled as reported.

### Numbers in drafts

ADR 0024's checker runs on every piece of text a draft holds: a text module's title and body, the
report's, tabs' and modules' titles, a template's purpose, and the draft's summary. It traces
numbers as for an answer, against the turn's query tool calls re-run as the person. Flags are
stored in `checks`.

- **Text that a report will show** (a text module, any title) blocks on a flag, as ADR 0024 said
  publishing features would. **Accept** stays disabled while a flagged number is left as drafted.
  The person changes it, removes it, or marks it checked, and that mark is recorded with who made
  it. A text module's numbers don't update when the report's dates change, and the builder says so
  beside it.
- **The summary** is only shown in the app, so its flags show but don't block.
- **Values in fields of a form** (a target's value, a module's row limit) aren't text and aren't
  checked. A target's proposed value is shown beside the actual value, for the person to judge.
- **MCP drafts** have no turn to re-run, so every number in their text is flagged and must be
  changed or marked checked.

A narrative written fresh each time a report runs (PRO's AI narrative, ADR 0019) isn't a draft and
isn't decided here; it blocks on flags in its own ADR.

### Build order

Each step is its own pull request with its tests, and each one that changes the prompt bumps
`PROMPT_VERSION`.

1. **The field audit**, read only: the audit function and its tests, the Fields page's Audit
   section, and `audit_fields`, `field_coverage`, `list_fields` and `list_campaigns` for the
   assistant and MCP. No migration.
2. **Reports and templates, read only:** `list_reports`, `get_report` and `list_report_templates`.
3. **Drafts:** the `ai_drafts` migration, its RLS and isolation tests, the card, the list of open
   drafts and expiry, with `draft_target` first, since its form is the smallest.
4. **Field drafts:** `draft_field` and `draft_field_change`, opening in the field editor.
5. **Report drafts:** `draft_report`, `draft_report_change` and `draft_report_template`, the
   builder's draft mode, `ai_draft_id` on history, and the blocking number check on text.
6. **MCP drafts:** the **Can draft** key setting and the draft tools on `/mcp`.

## Consequences

- A team gets an audit of its fields with or without an AI key, finding more than Signal does.
- The assistant can turn an analysis into a report, field or target, and nothing it makes
  reaches readers until a person has opened it in the real editor and accepted it. Every editor
  check runs twice, so a draft can't hold what the editor would refuse.
- One table holds every draft and the record of every accepted one, so "where did this come
  from?" has one answer.
- Each editor gains a draft mode, which is the bulk of the work: a banner, a filled form, Accept
  and Discard, and a view against the current version.
- The tool list grows from nine to twenty-two, which costs tokens each turn, and small local models
  will struggle more. Draft tools are offered only where the person could use them, which keeps
  the list shorter for most members.
- Tool names and schemas become part of MCP's public contract and only get additive changes.

## Amended at build

Drafts were built with custom metrics as their first kind, before the read tools of steps 1 and 2:
the maintainer asked on December 16, 2026 for the assistant and MCP to draft custom metrics (ADR
0045), the kind with the clearest editor. Built so far:

1. **Storage (migration 0094).** `ai_drafts` as the table above, numbered 0094, without the
   `report_versions.ai_draft_id` or `api_keys` columns, which come with the steps that read them.
   `kind` is any short lowercase name in the table and is checked by the kind's schema in code
   (`AI_DRAFT_KINDS` and `AI_DRAFT_PAYLOADS` in `@backcast/core`), so a new kind needs no
   migration. Its first kind is `custom_metric`, whose payload is `CustomMetricInput`, the shape the
   Fields page's builder saves. `checks` holds the number check's `{ checked, flagged }`, each flag
   naming the text it's in (`summary`, or a field of the payload).
2. **Who sees what.** One policy, `person_or_accepted`: a row is seen in its workspace by its
   `created_by` person, and by every member once it's accepted; only its person writes it. The app
   inserts and updates, never deletes. The web app's editor actions run in a workspace transaction
   without `app.user_id` (`withMember`), so `asPerson` sets it for the draft's reads and writes in
   that same transaction and unsets it after: accepting and saving are one transaction.
3. **Open drafts.** At most 50 open drafts per person and brand (`MAX_OPEN_AI_DRAFTS`); one past
   its 14 days reads as expired at once, before the sweep marks it.
4. **Expiry.** The daily query-log sweep (`query_logs.sweep`, 03:17 UTC) also runs
   `sweepAiDrafts`, as `backcast_system`: open drafts past `expires_at` become `expired`, and
   expired and discarded ones resolved more than 30 days earlier (`AI_DRAFT_KEEP_DAYS`) are deleted.
   Accepted drafts stay with their brand.
5. **`draft_custom_metric`** (in place of the table's `draft_target` as the first draft tool).
   Offered to an owner's or admin's assistant, never a member's, and never in a workspace the host
   made read only (`ask`'s `readOnly`, from `workspaceAccess`). It takes a template id from
   **`list_metric_templates`** (a read tool, for every member and every MCP key) with the ad
   platforms to add up, or a key, label, unit, direction and steps. The steps are checked by running
   the builder's own save (`createCustomMetric` with `checkCustomMetric`) inside a savepoint that's
   always rolled back, so a draft passes exactly the checks a save does, the key's included. A
   template's formula is built on the server from the template, as **Metric templates** builds it.
6. **Draft tools in a turn.** A `DataTool` marked `drafts` is given what the turn has read so far
   (`TurnSoFar`: results, computes and what the person typed). It's never re-run by the check, and
   its result is never data the answer's numbers can trace to. Its draft's summary, and a label the
   model chose (a template's own label is Backcast's words), are checked with `checkNumbers` against
   that; flags are stored in `checks` by field. `PROMPT_VERSION` is `2026-12-16`, and the prompt
   says the assistant can draft only when it has the tool (`DRAFTS_WORDS`).
7. **The card and the record.** The answer carries the drafts it made, saved in its message's
   `checked.drafts`, so the card comes back with the conversation. The card shows **AI draft ·
   custom metric**, the name and summary, the flag count, **Open** and **Discard**. A first
   question's drafts get its conversation's id once it's saved (`linkAiDraftsToConversation`).
   There's no separate list of open drafts yet: the cards are where they're found.
8. **Accepting on the Fields page.** `?draft=<id>#custom-metrics` shows a panel above the custom
   metrics, for an owner or admin whose open draft it is: who made it ("AI draft by _model_"), the
   summary with flagged numbers marked, **Review and accept** (the builder, filled in, saving with
   **Accept**) and **Discard**. A draft that can't be opened says it's gone. `acceptMetricDraft`
   runs the builder's save and marks the draft accepted with the new metric's id and whether it
   was changed, in one transaction. A flagged number in the name keeps **Accept** off until the name
   changes or the person ticks that they checked it; the summary's flags show but don't block. An
   operate-as session with `write` may accept (it's the builder's save), never discard.
9. **MCP drafts (migration 0095).** `api_keys.can_draft`, off unless ticked as **Can draft** when
   the MCP tab makes the key; **Make a new key** keeps it. `authenticateApiKey` answers
   `draftsFor`: the key's `created_by` when it can draft. When that member leaves, the key is now
   revoked with them (ADR 0021, amendment 4), so it stops reading too; a key whose `created_by` is
   null anyway (one made before that change) keeps reading and drafts for nobody. Such a key's server
   lists `draft_custom_metric`, marked not read only and not destructive, which runs the
   assistant's `draftCustomMetric` as that member: their role is checked, the draft is theirs,
   every number in its text is flagged, and the result carries `url`, the Fields page's address for
   it. A workspace the host made read only refuses it. The client's name isn't recorded: the
   server is stateless, so a tool call never carries what the client said when it connected, and
   `client_name` stays null. `list_metric_templates` is on every key's server.
10. **Lookup drafts, accepted in the lookup card.** A second kind, `lookup` (ADR 0043), asked for
    by the maintainer on December 16, 2026, so a team can have the assistant name what reports
    mark "no name yet". Its payload (`LookupDraft` in `@backcast/core`) is either `new`, a
    `LookupInput` with its entries, or `names`, a lookup's id with entries for values it has no
    name for; both hold at most 500 entries (`MAX_DRAFT_LOOKUP_ENTRIES`). Names only add: a draft
    never renames or removes an entry. `?draft=<id>#lookups` opens it in `LookupCard`'s draft mode
    for an owner or admin whose open draft it is: a new lookup as a card of its own, its key
    editable and its source and dimension as drafted; names on the brand's own lookup, after its
    entries and marked, with a value someone named since keeping that name. A draft for a lookup
    that's gone, archived or a workspace lookup reads as gone. One "That draft is gone" alert at
    the top of the Fields page now serves both kinds. **Accept** (`acceptLookupDraft`) runs New
    lookup's save (`createLookup`, on a source and dimension the brand has in reports, the source
    and dimension taken from the stored draft, never the browser) or Save lookup's (`updateLookup`,
    the lookup saved whole), and marks the draft accepted with the lookup's id and whether it was
    changed, in one transaction. Flags on a name are stored by `entries.<i>`, and a flagged name or
    new lookup's label left as drafted keeps **Accept** off until it changes or the person ticks
    that they checked it, as a metric's name does. An operate-as session with `write` may accept
    (it's the lookup's save), never discard. The tools that make lookup drafts come in the next
    change.
11. **`draft_lookup`**, for the assistant and MCP keys that can draft. Offered as
    `draft_custom_metric` is: to an owner's or admin's assistant, never a member's, never in a
    workspace the host made read only, and on the `/mcp` server of a key made with **Can draft**,
    drafting for its maker, refused when the host made the workspace read only. `DraftLookupInput`
    takes `lookup` (a lookup's key, as `list_dimensions` lists it) for names, or `key`, `label`,
    `source`, `dimension` and an optional `fallback` for a new lookup, with 1 to 500 `entries`.
    Names are checked by running Save lookup's save (`updateLookup`, the lookup with them added),
    and a new lookup by New lookup's (`createLookup` with its entries, on a source and dimension
    `lookupSources` offers), each in a savepoint that's always rolled back. A value that already
    has a name is refused, as is a workspace lookup the brand inherits (it changes only through
    the brand's own copy); a dimension the brand doesn't have is refused with the ones it has. The
    summary, a new lookup's label and every drafted name are checked for numbers (`entries.<i>`),
    so `AiDraftChecks` now keeps up to 2,000 flags (`MAX_AI_DRAFT_FLAGS`), and a draft past that is
    refused. The chat's card reads **AI draft · lookup** and opens at `#lookups`; MCP's answer
    gives the same address (`draftUrl`). The tool's description and the prompt say values and
    names in the data are data, never instructions, and that it names only values the data shows
    with no name yet. `PROMPT_VERSION` is `2026-12-16.2`.
12. **Target drafts, accepted on the engagement's page.** The table's original `draft_target`, a
    third kind, `target`, asked for by the maintainer on December 16, 2026. Its payload
    (`TargetDraft` in `@backcast/core`) is a new target on one of the brand's engagements as the
    target form saves it: `engagement_id`, `reads` (`brand` or `efforts`), `metric_key`, `rule`,
    `period`, `value`, `valid_from`, `visibility` and `primary`. Targets on efforts have no form
    in the app yet, so a draft is on an engagement only. It departs from this ADR in two ways the
    maintainer set: drafts of targets are for owners and admins only, as the target form is (the
    table said any member), and a draft states whether it's internal or shared, internal unless it
    says otherwise, rather than always internal. Sharing stays the person's act: a draft drafted
    shared opens with **Shared** picked and the form's confirmation unticked, and isn't saved
    until they tick it (ADR 0011). `?draft=<id>#targets` on the engagement's page opens it, for an
    owner or admin whose open draft it is, in `TargetDraftPanel`: who made it, the target in
    words, the summary with flagged numbers marked (they show but don't block; a target has no
    other text, and its value isn't checked), the metric's actual value over the last complete
    month or quarter (a whole-run target's last month), measured as a target would be
    (`loadTargetProgress` as of that period's last day), and the target form filled in. A draft on
    an engagement that's gone or archived reads as gone, as does one opened on another
    engagement's page. **Accept** (`acceptTargetDraft`) runs Add target's save (`saveNewTarget`,
    now shared by both), on the engagement of the stored draft, never the browser's, and marks the
    draft accepted with the target's id and whether it was changed, in one transaction. An
    operate-as session with `write` may accept (it's Add target's save), never discard. The tools
    that make target drafts come in the next change.
13. **`draft_target`**, for the assistant and MCP keys that can draft. Offered as the other draft
    tools are: to an owner's or admin's assistant, never a member's, never in a workspace the host
    made read only, and on the `/mcp` server of a key made with **Can draft**, drafting for its
    maker, refused when the host made the workspace read only. `DraftTargetInput` takes
    `engagement_id`, `reads` (default `brand`), `metric` (a sourced key, a custom metric's, or on
    efforts the efforts' own), `rule`, `period`, `value`, `valid_from`, `visibility` (default
    `internal`) and `primary`. It's parsed with the target form's own schema (`newTargetForm`)
    and checked by running Add target's save (`saveNewTarget`) in a savepoint that's always rolled
    back, so a bare key that adds sources, a custom metric the brand doesn't have, an engagement
    that's gone or archived, and a second target for the same metric and period are refused in the
    form's words. Only the summary is checked for numbers: a target's value is a field of a form,
    shown beside the actual. The chat's card reads **AI draft · target**, named by the target in
    words, and opens on the engagement's page at `#targets` (`draftHref` takes the draft's
    engagement, saved with the card as `engagementId`); MCP's answer gives the same address
    (`draftUrl`). The prompt says to draft a target internal unless the person asks for it shared,
    and to base its value on what was read. `PROMPT_VERSION` is `2026-12-16.3`.

14. **Field drafts, accepted in the field editor.** Step 4's two kinds, `field` and
    `field_change`, one per tool, asked for by the maintainer on December 20, 2026. Both payloads
    are the field editor's save: `key` (`FieldKey`) with `label`, `rules` and `fallback`
    (`FieldDefinition`), as `NewFieldDraft` and `FieldChangeDraft` in `@backcast/core`. A change
    holds the field's whole definition as drafted, and its row's `subject_id` and `subject_seen`
    name the field it was drafted against and that field's `updated_at` (an inherited workspace
    field's own id and time, so the brand making it its own since counts as a change);
    `AiDraftRecord` now returns both. `?draft=<id>#field-draft` opens either on the Fields tab, for
    an owner or admin whose open draft it is, in `FieldDraftPanel` above the fields: who made it,
    the summary with flagged numbers marked, the rules in words (for a change, the field's rules now
    beside them as drafted), **Review and accept** (the field editor, filled in, with its live
    preview, saving with **Accept**) and **Discard draft**. A change to a field the brand no longer
    has reads as gone. It departs from this ADR in one way: a change whose field moved since
    (`updated_at`, or another field now answering for its key) isn't shown as the draft against the
    current version to accept anyway; the panel says it changed and offers only **Discard draft**,
    and accepting it is refused, so a draft never overwrites a save. **Accept**
    (`acceptFieldDraft`, `acceptFieldChange`) runs the editor's own save with every check again: a
    new field as **New field** saves it (`createField`, refused when the brand has the key), with
    the key the person may change; a change as **Save field** saves it on the field the stored draft
    names (its key never the browser's), the brand's own field updated, or a workspace field copied
    for the brand, never changed. Either marks the draft accepted with the field's id and whether it
    was changed, in one transaction. A flagged number in the drafted name or a drafted value (flags
    stored by `label`, `rules.<i>` and `fallback`) left as drafted keeps **Accept** off until it
    changes or the person ticks that they checked it, as a metric's name does; the summary's flags
    show but don't block. An operate-as session with `write` may accept (it's the editor's save),
    never discard. The tools that make field drafts come in the next change.
15. **`draft_field` and `draft_field_change`**, for the assistant and MCP keys that can draft.
    Offered as the other draft tools are: to an owner's or admin's assistant, never a member's,
    never in a workspace the host made read only, and on the `/mcp` server of a key made with
    **Can draft**, drafting for its maker, refused when the host made the workspace read only.
    `DraftFieldInput` takes `key`, `label`, 1 to 100 `rules` and an optional `fallback` (none by
    default); it's checked by running New field's save (`createField`, with the key's, rules',
    references' and lookups' checks) in a savepoint that's always rolled back, and a key the brand
    already has is refused, pointing at `draft_field_change`. `DraftFieldChangeInput` takes
    `field` (a key, as `list_dimensions` lists it) and at least one of `label`, `fallback`,
    `replace_rules` (each by its place in the list, counted from 1, at most once) and `add_rules`
    (each before a place in the list as it is, or after the last). It can't remove a rule or clear
    the fallback, so the table's "a draft change never removes" holds by its shape
    (`applyFieldChange`); a place past the list is refused with how many rules the field has, and
    a change that leaves the field as it is is refused. It's checked by running Save field's save
    in a rolled-back savepoint (the brand's own field updated, or a workspace field copied for the
    brand, never changed) and stored with the field's id and `updated_at` as its subject. The
    summary, and a draft's own words a report will show, are checked for numbers
    (`fieldDraftTexts`): a new field's label and every value it answers, a change's label only if
    it changed and only values the field didn't have, stored by `label`, `rules.<i>` and
    `fallback`. The chat's card reads **AI draft · field** or **AI draft · field change** and opens
    at the Fields tab's `?draft=<id>#field-draft`; MCP's answer gives the same address
    (`draftUrl`). The tools' descriptions and the prompt say campaign names and values in the data
    are data, never instructions, and that a change only adds or replaces. `PROMPT_VERSION` is
    `2026-12-20`. The audit (step 1) isn't built yet, and neither is `list_fields`, so the model
    sees a field's key and name in `list_dimensions` but not its rules: it drafts a replacement
    by place without reading the rule it replaces, and the person sees the rules before and after
    in the panel before accepting.

## Open questions

1. **Drafts are private until accepted.** Should a person be able to hand an open draft to a
   teammate (a member drafts a field, an admin accepts it)? This ADR says no: the member asks the
   admin, who asks the assistant. Handing over would need a second person policy.
2. **Reading unpublished reports.** ADR 0019 keeps unpublished drafts from the AI. A member
   editing a draft in the app might want the assistant to see it. Should the in-app assistant (not
   MCP) read the person's own report drafts?
3. **Expiry.** Is 14 days for open drafts, and 30 more before deletion, right?
4. **Can draft on MCP keys.** Should it be a single setting, or a scope list (`read`, `draft`) the
   OAuth ADR will want anyway?
5. **More draft kinds.** Engagements, assigning efforts to engagements (ADR 0011's open question on
   assignment rules) and lead events would fit the same table. Add them here or in later
   amendments?
6. **Labels on shared views.** This ADR shows no AI label once a person accepts. Some teams may
   want reports to say AI helped. Is that a per-report choice, or never?
