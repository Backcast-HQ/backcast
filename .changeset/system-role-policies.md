---
"@backcast/db": patch
"@backcast/docs": patch
---

`migrate up` now works on managed Postgres (Amazon RDS, Cloud SQL, Azure Database for PostgreSQL, Neon, Supabase), migrating as the admin user the service gives you. Self-hosting docs explain the steps.

A database role permission changed. `backcast_system`, the role used for sign-in and for the few tasks that look across workspaces, no longer has `BYPASSRLS`. Instead, every table with Row Level Security has a `system_all` policy that lets that role, and only that role, see and write every row. Migration 0034 adds the policies first and removes the attribute after, in one transaction, so the role sees the same rows throughout. Where the migrating role can't change the attribute, it logs a notice and carries on; migrating down gives the attribute back where it can.

Nothing is needed from you: run `migrate up` as usual. If one Postgres server holds several Backcast databases, upgrade them together, since roles are shared across the server.
