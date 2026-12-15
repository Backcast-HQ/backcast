import { foreignKey, jsonb, pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";
import { brands, workspaces } from "./tenancy.ts";

// Mirrors migrations/0084_source_migration/up.sql (ADR 0042). The drift test fails if the two
// disagree.

/**
 * Each brand the move to sources has finished (ADR 0042, Migration), so the job runs once per
 * brand. `summary` holds a SourceMigrationSummary from @backcast/core.
 */
export const sourceMigrations = pgTable(
  "source_migrations",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id").notNull(),
    migratedAt: timestamp("migrated_at", { withTimezone: true }).notNull().defaultNow(),
    summary: jsonb("summary").$type<unknown>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.brandId] }),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
  ],
);
