# 0004. Core data model

- Status: Accepted
- Amended by: [0010](0010-logins-and-connections.md): connections hold no
  credentials; logins do, linked to connections many to many.
- Amended by: [0011](0011-engagements-and-efforts.md): no initiatives; efforts are created from
  platform campaigns, belong to a client and may have no engagement; targets sit on engagements
  or efforts and are internal or client-visible. 0011 holds those tables' columns.
- Amended by: [0012](0012-brand-not-client.md): the client is a brand, and a target shown
  beyond the team is `shared`.
- Amended by: [0014](0014-custom-dimensions.md): custom dimensions have no stored `overridden`
  flag; a brand's field overrides the template of its key, and reset deletes it.
- Date: 2026-12-07

## Context

An earlier in-house tool has the shape we want (programs, initiatives, efforts, targets with
versions, links from efforts to platform campaigns) but stores money and targets as floats, scopes
by company instead of a tenant, keeps fees, hours and project-tool links that belong to one agency, and
stores weekly values by hand.

## Decision

Workspace > Client > Engagement > Initiative > Effort, with Targets on Initiatives and Efforts.
All ids are UUIDv7 (time-ordered). Every table below except users has `workspace_id`, and it leads
each unique key. Money and target values are `numeric`, never floats.

| Table               | Grain and key                                                                   | Owner package    | Notes                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspaces`        | one per tenant; `id`                                                            | db               | `workspace_id = id`; name, slug, default currency and time zone                                                                                       |
| `users`             | one per person; `id`, unique email                                              | db (Better Auth) | Not tenant-owned (ADR 0001 appendix)                                                                                                                  |
| `memberships`       | user per workspace; (`workspace_id`, `user_id`)                                 | db               | Role: owner, admin, member                                                                                                                            |
| `clients`           | one per brand; (`workspace_id`, `id`)                                           | db               | `reporting_tz` (IANA), `reporting_currency` (ISO 4217), archived flag                                                                                 |
| `connections`       | one per platform account per client                                             | connectors-sdk   | Provider, external account id, encrypted credentials, account time zone and currency, chosen API version (in `config`), `in_reports` flag (see below) |
| `sync_state`        | one per connection and stream                                                   | connectors-sdk   | Cursor, backfilled-from date, last success, health                                                                                                    |
| `engagements`       | one per piece of work for a client                                              | goals            | Name, start and end dates, status. No fees, rates or hours (agency-specific)                                                                          |
| `initiatives`       | one per goal within an engagement                                               | goals            | Name, goal, lead, dates                                                                                                                               |
| `efforts`           | one per campaign-level activity                                                 | goals            | Channel, goal type, owner, status, dates, budget (`numeric` with currency)                                                                            |
| `effort_links`      | effort to platform object                                                       | goals            | Connection, object type (campaign, ad set, flow), external id. This is how an effort maps to warehouse rows                                           |
| `targets`           | one per metric per initiative or effort                                         | goals            | Metric key from the catalog, rule (reach, stay above, stay below), period (month, quarter, whole effort), revenue scope, primary flag                 |
| `target_versions`   | a target's value over time; (`target_id`, `valid_from`)                         | goals            | `value numeric`, `baseline numeric`, `valid_from`, `valid_to`. History is judged on the version in force at the time                                  |
| `custom_dimensions` | per client or workspace template; (`workspace_id`, `client_id` nullable, `key`) | semantic         | Ordered if/then rules with a fallback (custom dimensions). `overridden` flag on seeded rows, `enabled`                                                |
| `custom_metrics`    | same key as `custom_dimensions`                                                 | semantic         | Formula over catalog metrics and measures, unit. `overridden`, `enabled`                                                                              |
| `lookup_tables`     | per client or workspace template                                                | semantic         | Name, key field; entries in `lookup_entries` (`lookup_table_id`, key, value). Compiled into a rule dimension                                          |
| `api_keys`          | one per key; (`workspace_id`, `key_id`)                                         | core             | `client_id` nullable (null = every client in the workspace), secret hash, `last_used_at`, `revoked_at`. The secret is shown once                      |
| `query_logs`        | one per API query; (`workspace_id`, `id`)                                       | core             | Request key, field names, duration, row count, caller. No values. Swept after 30 days                                                                 |

The metric catalog itself is code in `packages/semantic`, not a table: a metric is defined once,
reviewed in a PR, and the same in every workspace. Custom dimensions, custom metrics and lookup
tables are the extension, and they belong to a client: one client's campaign naming rules are not
another's. A row with a null `client_id` is a workspace template that every client inherits until
it defines its own field with the same key, and a client can copy fields from another client.
Seeded rows carry `overridden`, so reseeding a template never overwrites a client's edit.
The unique key uses `NULLS NOT DISTINCT` (Postgres 15+) so a workspace can't hold two templates
with the same key.

A connection's `enabled` flag says whether data keeps loading; `in_reports` says whether its data
answers queries. Changing what a report counts uses `in_reports` or a filter, never `enabled`:
pausing ingestion leaves gaps in history that are expensive to refill.

Manual values (a metric no connector supplies) are stored at daily or monthly grain in
`manual_values`, never weekly.

### Time zones and currency

- A client has one reporting time zone and one reporting currency. Dashboards, targets and pacing
  use them. Warehouse facts keep their source zone and currency (ADR 0002).
- Each connection records its account's time zone and currency, so a non-USD or out-of-zone
  account is visible in the UI and, for currency, in query warnings. A platform's day counts as
  the brand's day of the same date, said on the connection, not in query warnings (ADR 0028).
- "Today" is always computed in the client's reporting zone. There is no global agency zone.

## Consequences

- Targets and pacing can be checked against exact numbers, and changing a target does not
  rewrite history.
- Moving data in from an older tool is a one-off migration outside this repo. Backcast keeps no
  other tool's ids or query API: the query API is designed for Backcast, and tools that move over
  change to fit it (decided by EJ, December 7, 2026).
- Every new table needs its grain, key and owner added here, which keeps the model reviewable.

## Open questions

These are follow-ups outside the decision; answering one tunes a setting or adds to the design
without changing what was decided.

- Whether `engagements` need a type (retainer, project) in core, or that stays a PRO field.
