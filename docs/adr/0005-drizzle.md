# 0005. Drizzle for queries, hand-written SQL migrations with up and down

- Status: Accepted
- Date: 2026-12-07

## Context

CLAUDE.md picks Drizzle, subject to a spike proving two things: that RLS session settings work
cleanly (ADR 0001), and that raw warehouse SQL (partitions, delete-and-insert, exact numerics) is
comfortable to write. Prisma is the fallback only on a real blocker.

## Spike result

`packages/db/test/tenant.test.ts` builds a throwaway schema and a login role without `BYPASSRLS`,
connects as that role through Drizzle (`drizzle-orm` 0.45 on `pg`), and checks:

| Check                                                                                     | Result                                              |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `withWorkspace` sees only its workspace's rows                                            | Pass                                                |
| No workspace set: zero rows, not an error                                                 | Pass                                                |
| The setting does not survive into the next use of a pooled connection                     | Pass (`set_config(..., true)` is transaction-local) |
| 20 concurrent transactions for two workspaces on a 5-connection pool never mix rows       | Pass                                                |
| Insert into another workspace is rejected by `WITH CHECK` (SQLSTATE 42501)                | Pass                                                |
| Non-UUID workspace id rejected before any SQL runs                                        | Pass                                                |
| Delete-and-insert restatement over two monthly partitions, retried, gives the same totals | Pass                                                |
| `numeric(20, 6)` sums come back as exact strings (`"1234567.991234"`)                     | Pass                                                |
| Selecting a partition directly, bypassing the parent's policy, is refused                 | Pass (no grants on partitions)                      |

No blockers. Two findings:

1. Drizzle wraps driver errors as "Failed query: ..." with the Postgres error as `cause`. Code that
   branches on SQLSTATE uses `postgresError()` from `@backcast/db`, which unwraps it.
2. `drizzle-kit` (0.31) generates forward migrations only. It has no down migrations, and CLAUDE.md
   requires up and down tests for every schema change.

## Decision

1. Use Drizzle (`drizzle-orm` with `node-postgres`) for typed table definitions and queries in the
   app, and its `sql` template for warehouse and semantic layer SQL. Prisma is not needed.
2. Migrations are hand-written SQL in `packages/db/migrations/NNNN_name/` as `up.sql` and
   `down.sql`, applied by a small migrator in `packages/db` that records them in
   `public.schema_migrations` and runs each file in a transaction. RLS policies, roles, grants and
   partitions are ordinary SQL in those files, where a reviewer can read them.
3. `drizzle-kit generate` may be used locally to draft the SQL for a table change, but the
   committed `up.sql` is the source of truth.
4. Two tests keep the TypeScript schema and the SQL honest:
   - Up, down, up: every migration applies, reverts to an empty schema, and applies again.
   - Drift: after all migrations, every Drizzle table's columns, types and nullability match
     `information_schema`, and every table with a `workspace_id` column has RLS enabled and forced.
5. App and worker code reach tenant data only through `TenantDatabase` (`withWorkspace`,
   `withUser`). It has no method that returns an unscoped client.

## Consequences

- Each schema change is written twice (TypeScript table and SQL). The drift test catches
  mismatches, and the SQL is where policies live anyway.
- No dependency on drizzle-kit's migration runner or its snapshot format.
- Drizzle's numeric columns return strings, which suits exact money; conversions to numbers happen
  only at display time.
