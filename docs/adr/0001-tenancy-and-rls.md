# 0001. Tenancy: `workspace_id` everywhere and RLS

- Status: Accepted
- Amended by: [0012](0012-brand-not-client.md): the client is a brand, and a target shown
  beyond the team is `shared`.
- Amended by: [0018](0018-system-role-policies.md): `backcast_system` sees every workspace
  through a `system_all` policy on each table, not `BYPASSRLS`.
- Amended by: [0060](0060-brand-scopes-and-clients.md): the database also enforces which brands a
  member reads, with `app.brand_ids` and a second policy.
- Date: 2026-12-07

## Context

Backcast is multi-tenant from the first table. The tenant is the workspace: an agency, or a brand
running Backcast for itself. Cloud puts many workspaces in one database; self-hosted installs usually
have one, but run the same code. A missed `WHERE workspace_id = ...` in an app query is the classic
way one tenant sees another's data, and with an AI assistant and an MCP server issuing queries, the
number of query paths will grow quickly. Scoping by client in application code alone isn't enough.

## Decision

1. Every tenant-owned table, in every schema including the warehouse, has a non-null
   `workspace_id uuid` column, and it leads the primary key or a unique index so lookups and
   partitions stay workspace-local.
2. Every such table has `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`, with one policy
   for all commands: `USING (workspace_id = app_workspace_id())` and the same `WITH CHECK`.
   `app_workspace_id()` is a SQL function returning
   `nullif(current_setting('app.workspace_id', true), '')::uuid`. The `nullif` matters: once a
   pooled connection has set the value in an earlier transaction, Postgres reports it as an empty
   string rather than null, and a bare `''::uuid` cast raises an error. When unset, the function
   is null, the comparison is null, and no rows match. The default is to fail closed.
3. Three database roles:
   - `backcast_owner` owns the schema and runs migrations. The app never connects as it.
   - `backcast_app` is what the web app and worker use. It is not a superuser, does not own tables,
     and does not have `BYPASSRLS`.
   - `backcast_system` has `BYPASSRLS` and is used only by named system tasks that must see every
     workspace (the job dispatcher choosing whose sync runs next, partition maintenance, Cloud
     billing usage counts). Each use goes through one helper that logs the task name.
4. All tenant data access goes through one helper in `packages/db`,
   `withWorkspace(workspaceId, fn)`. It opens a transaction, runs
   `select set_config('app.workspace_id', $1, true)` (transaction-local, so it is safe with a
   transaction-mode pooler), and passes `fn` a client that only exists inside that transaction.
   There is no exported way to get an unscoped `backcast_app` client.
5. Tables that only make sense across tenants (users, sessions, and global reference data such as
   currencies and FX rates) are listed in this ADR's appendix as they're added, with the reason.
   They have no `workspace_id`. Users see their own rows through a separate `app.user_id`
   setting; reference data is read-only to `backcast_app`.
6. Partitioned warehouse tables: the policy is on the parent, and `backcast_app` gets privileges on
   the parent only, never on partitions, so queries can't bypass the parent's policy by naming a
   partition.
7. Every new query path ships a tenant isolation test that writes rows into two workspaces and
   proves workspace A sees none of B's rows, including the case where no workspace is set.

Client-level access (a person who may only see some clients in a workspace) is enforced in the
application and the semantic layer for now. The PRO client-scoped roles plug in through
`plugin-api`; if they need database enforcement later, they add an `app.client_ids` setting and a
second policy, which this design allows without rework.

## Consequences

- Isolation holds even when application code forgets a filter, and the AI and MCP query paths get
  the same protection for free.
- Every request pays for a transaction and one `set_config`. That cost is small next to the
  queries themselves.
- Long jobs must open a scoped transaction per unit of work rather than hold one for the whole
  sync.
- Migrations need care: they run as `backcast_owner`, and each new table must add the policy in the
  same migration. A CI check will list tenant tables without RLS and fail.
- PR 6 (Drizzle spike) has to prove Drizzle can run `set_config` and the queries in the same
  transaction on one connection.

## Appendix: tables without `workspace_id`

| Table                                            | Why                                                                                                                                                                          |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`, `sessions`, `accounts`, `verifications` | A person can belong to several workspaces; users see their own rows through `app.user_id`                                                                                    |
| `wh.fx_rates`                                    | Daily exchange rates are the same for everyone. Read-only to `backcast_app` (a select-only policy and grant); filled by a system job                                         |
| The `pgboss` schema                              | pg-boss's job queues (ADR 0008). Jobs carry ids, never tenant data; the work they do opens `withWorkspace`. Installed by the migrate step; the app roles get row rights only |
