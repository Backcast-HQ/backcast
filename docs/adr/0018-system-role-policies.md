# 0018. The system role crosses workspaces through policies, not BYPASSRLS

- Status: Accepted
- Amends: [0001](0001-tenancy-and-rls.md), [0007](0007-auth.md): `backcast_system` no longer has
  `BYPASSRLS`; every table with row level security gives it a `system_all` policy instead, the sign-in
  tables included.
- Date: 2026-12-09

## Context

ADR 0001 gave `backcast_system` the `BYPASSRLS` attribute so named system tasks (sign-in, the sync
dispatcher, FX rates, invitations, sweeps) could see every workspace. `migrate up` creates that role.

Managed Postgres doesn't hand out a superuser. The admin user on Amazon RDS, Cloud SQL and Azure
Database for PostgreSQL has `CREATEROLE` and `CREATEDB` but neither `SUPERUSER` nor `BYPASSRLS`, and
Postgres only lets a role that holds `BYPASSRLS` grant it. So `migrate up` failed there on its first
statement, even when the role already existed: Postgres checks the permission before it notices the
duplicate. Neon and Supabase give their admin `BYPASSRLS`, so they worked.

A second problem hid behind it. Tables force row level security on their owner too, so a migrating
role that is neither a superuser nor `BYPASSRLS` sees no rows. A migration that fixes existing data
would quietly change nothing.

## Decision

1. `backcast_system` has no `BYPASSRLS`. Every table with row level security, in every schema, has
   a policy `system_all`, `to backcast_system using (true) with check (true)`, added in the
   migration that creates the table. Partitioned tables have it on the parent only, like their other
   policies (0001 rule 6).
2. Migration 0034 adds the policies to every existing table, then takes the attribute away in the
   same transaction. Where the migrating role may not change it, it says so and carries on.
3. Where the migrating role is neither a superuser nor `BYPASSRLS`, the migrate step makes it a
   member of `backcast_system`, so the same policies let migrations see every row.
4. A test fails when a table with row level security lacks `system_all`, when `system_all` names
   any role but `backcast_system` or filters anything, and when any other policy lets every row
   through (exchange rates' read-only policy aside).

## Consequences

- `migrate up` works on managed Postgres with the admin user it comes with.
- What the system role reaches is listed in the schema, table by table. A new table is closed to
  it until its migration adds the policy, rather than open by default.
- Each new table with row level security needs one more line in its migration, and the catalog test
  catches it if missing.
- Roles are cluster-wide. A cluster holding several Backcast databases shares one `backcast_system`,
  so every database in it must be migrated past 0034 at about the same time.
- Self-hosted installs need do nothing: the system role sees the same rows as before.

## Open questions

None.
