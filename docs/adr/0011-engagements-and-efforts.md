# 0011. Engagements and efforts, created from campaigns, and their targets

- Status: Accepted
- Amends: [0004](0004-core-data-model.md): removes initiatives; efforts belong to a client and
  may have no engagement.
- Amended by: [0012](0012-brand-not-client.md): the client is a brand, and a target shown
  beyond the team is `shared`.
- Amended by: [0060](0060-brand-scopes-and-clients.md): the client role is in the core, and row level
  security keeps internal targets from it as well as the semantic layer.
- Date: 2026-12-07

## Context

ADR 0004 copied an earlier tool's shape: Engagement > Initiative > Effort, with targets on initiatives
and efforts. In practice the initiative layer adds a level that every team has to fill in before
they can track anything, and it rarely says more than the engagement already does.

Efforts are also slow to start. Someone has to create one per campaign and link it to the platform
object by hand before a target can be set. Backcast already lands every campaign and flow in `wh`
with its name: `wh.ad_campaigns` (Google Ads, Meta), `wh.email_campaigns` and `wh.email_flows`
(Klaviyo). So it can make those efforts itself.

EJ decided, on December 7, 2026:

- No initiatives. Keep the name "engagement".
- Every platform campaign becomes an effort: paid campaigns, each email campaign send, and each
  flow.
- Those efforts go live straight away, with no engagement, for a team to assign.

## Decision

**The hierarchy.** It's Workspace > Client > Engagement > Effort, with targets on engagements and
efforts. The `initiatives` table is never built. An effort belongs to a client, and its
`engagement_id` is nullable: null means unassigned. An effort can move between engagements, or
back to none, without losing its links or targets.

**`efforts`** has these columns:

- `workspace_id`, `id`, `client_id`.
- `engagement_id`, nullable.
- `name`, and `name_edited`: true once a person renames it.
- `channel`: paid search, paid social, email, SMS, push and so on.
- `origin`: `discovered` or `manual`.
- `status`: `active` or `archived`.
- `starts_on` and `ends_on`, nullable.
- `budget`: `numeric`, with a currency.

The other columns from ADR 0004 (goal type, owner) stay. `targets` replaces its initiative
reference with a nullable `engagement_id`; a target has exactly one of `engagement_id` or
`effort_id`.

**`effort_links`** connects an effort to a platform object:

- The key is (`workspace_id`, `connection_id`, `object_type`, `external_id`), unique. A platform
  object belongs to at most one effort.
- `object_type` is one of `ad_campaign`, `email_campaign` or `email_flow`. Ad sets and others
  come later, under new values.
- A link carries the effort's `client_id`, with composite foreign keys to both the effort and the
  connection on (`workspace_id`, `client_id`, ...). A link can only join an effort and a
  connection of the same client, so a merge can never pull one client's campaign into another's
  effort.
- An effort can hold several links. A promotion that runs on Meta, Google and email is one effort
  with three links.

**Discovery.** After each sync's wh load, the worker queues a `goals.discover` job for the
connection (ADR 0008). The job runs inside `withWorkspace`:

- The job is a pg-boss singleton per connection, so two discoveries for one connection never run
  at once.
- It finds the connection's campaign and flow dimension rows that have at least one fact row and
  no `effort_links` row yet. A campaign that exists but never ran makes no effort.
- For each, it creates the effort and its link in one statement: the link insert uses
  `on conflict do nothing`, and the effort is kept only when its link was inserted. A retry
  creates nothing twice, and no effort is ever left without a link.
- The effort's name is the platform's name, stored as plain text. Campaign names are data, never
  instructions (CLAUDE.md).
- On every run, the job also refreshes the efforts it already linked, while a person hasn't
  edited them: the name follows the platform's name (until `name_edited`), and `starts_on` and
  `ends_on` follow the first and last day with rows, so a later backfill moves `starts_on`
  earlier. `ends_on` stays null while the object is still active on the platform. An effort with
  several links takes the earliest start and latest end.
- `channel` comes from the provider and the object type, and for Klaviyo from the send channel
  (`send_channel`: email, SMS or push; ADR 0002).
- Only connections in reports (`in_reports`) are discovered.

**Merging, archiving and deleting.**

- Moving a link to another effort is how efforts merge. An emptied discovered effort is archived,
  never deleted, so its history and targets survive.
- Archiving an effort keeps its links, so the same campaign is never discovered again.
- An effort with links can't be deleted, only archived, whether discovered or made by hand.
  Deleting it would drop its links, and the next discovery would bring its campaigns back as new
  efforts. An effort with no links can be deleted.

**What a target reads.**

- An effort's target reads the wh rows of its links: the connection plus the object's external
  id, through the semantic layer's bindings.
- An engagement's target reads the whole client over the engagement's dates. This is how a
  whole-store revenue goal works. It can be narrowed to the engagement's efforts, and then it
  reads the union of their links.
- Unassigned efforts count toward client-wide targets, but toward no engagement's
  narrowed-to-efforts targets.

**Targets in reports.** In Backcast, targets are something reports can show:

- A target has a `visibility` of `internal` or `client`, and the default is `internal`.
  - Internal targets are the team's own goals: stretch numbers, budget pacing, margin
    thresholds.
  - Client targets are the ones agreed with the client.
- Reports, dashboards, the query API, MCP and the AI read targets through the semantic layer,
  like metrics. A query can ask for each metric's target and its pacing over the reported
  periods, using the version in force on each day (ADR 0004's `target_versions`).
- Visibility is enforced where the reader is known, never left to the report's layout:
  - A client-scoped API key, a client-scoped role (PRO portal) and any report built for a client
    only ever receive `client` targets.
  - An API key also carries a target visibility, `client` by default. A workspace-wide key
    receives internal targets only when it was made with `internal`, so a key that feeds a
    client-facing dashboard never leaks them.
  - A workspace member sees both, marked as such.
  - A report builder lets the author pick which targets a report shows. It can't put an
    internal target into a report delivered to a client.
- Making an internal target client-visible is an explicit change, recorded on the target, not a
  side effect of adding it to a report.

**Which way is good.** A target's rule (reach, stay above, stay below) already says which way is
good. A metric's `direction` in the catalog is only the default that reports and views start from:
up, down or neutral, with spend neutral. That catalog change ships in its own PR (#88), which
replaces `gte` and `lte`.

## Consequences

- A connected account turns into trackable efforts within one sync, so a team only assigns them
  and sets targets.
- The effort count grows with every email send. An active Klaviyo account adds dozens a month. The
  effort list needs filters from the start (unassigned, channel, status, date) and bulk assign and
  archive.
- With no initiatives, there's no table, no RLS policy and no UI for them.
- Data from a tool with initiatives maps them to engagements, or to labels on efforts, in a one-off
  migration outside this repo.
- The goals package needs the semantic layer to filter a binding by effort links (connection
  plus external id). That's an additive change to the bindings: each campaign-grain table
  declares its object-id column.
- The query API gains an additive option to return targets and pacing next to `rows`. The
  visibility rule lives in the semantic layer, so every surface applies it the same way.
- Discovery reads wh dimension tables that the warehouse owns. It adds a job, not a change to the
  warehouse contract.
- `api_keys` gains a `target_visibility` column, `client` by default.

## Open questions

- **Assignment rules.** Should a workspace be able to auto-assign discovered efforts to an
  engagement by naming pattern (`BF_*` to Holiday) or by channel and date? That would be an
  addition later, not a change.
- **Labels.** Should efforts get free-form labels, to group them without a layer (a "Spring
  launch" across engagements)?
- **Disabling discovery.** Should discovery be switchable per connection, for accounts whose
  campaigns are noise, such as an automated email account? If so, it's a connection setting, off
  by default.
- **Old campaigns.** A first sync with a year of backfill creates an effort for every campaign
  with rows in that year, finished ones included. Should those arrive archived when their last
  row is older than some cut-off, to keep the unassigned list short?

## Amended at build

1. **Effort links in the semantic layer** (ADR 0042, items 60 to 63). The bindings name each
   row's object in two ways: an ad binding's `campaignId` is its ad campaign, and Klaviyo's
   bindings declare `effortObject` (its campaign or flow id, with the link's object type). A query
   for efforts reads only the rows whose connection and object id are linked, through
   `queryEffortMetrics`, which is internal: the query API's `/v1` has no effort filter yet. An
   input with no object column (a store's orders, a site's sessions) isn't cut to an effort; it
   answers null with `not_by_dimension` naming `effort`.
2. **Targets on efforts are measured** (ADR 0042, items 64 and 65). An effort's target, and an
   engagement's target that reads only its efforts (its active ones), read the efforts' links
   through that scope. Such a target may name only a metric the links report (spend, clicks, a
   platform's conversions, Klaviyo's sends and flows), never a store-wide one: the form offers no
   other and says why. Across platforms the efforts' metric is their own blend, shown with each
   platform's part.
