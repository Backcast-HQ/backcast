import {
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { brands, memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0085_lookup_tables/up.sql (ADR 0043). The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A brand's lookups, or a workspace's templates (null `brand_id`): names for one source's
 * dimension's values. `fallback` holds a LookupFallback from @backcast/core.
 */
export const lookupTables = pgTable(
  "lookup_tables",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("lookup_tables_id_key"),
    /** Null: a workspace template. */
    brandId: uuid("brand_id"),
    key: text("key").notNull(),
    label: text("label").notNull(),
    /** A provider, or `connection:<id>` for a generic connector. */
    source: text("source").notNull(),
    dimension: text("dimension").notNull(),
    fallback: jsonb("fallback").$type<unknown>().notNull().default({ kind: "raw" }),
    archivedAt: instant("archived_at"),
    /** Members of this workspace; each set null (only that column) when they leave. */
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique("lookup_tables_workspace_id_brand_id_key_key")
      .on(t.workspaceId, t.brandId, t.key)
      .nullsNotDistinct(),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (created_by) and (updated_by) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    foreignKey({
      columns: [t.workspaceId, t.updatedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);

/** A lookup's entries: the key as saved, what matching compares, and the name. */
export const lookupEntries = pgTable(
  "lookup_entries",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    lookupTableId: uuid("lookup_table_id").notNull(),
    key: text("key").notNull(),
    matchKey: text("match_key").notNull(),
    value: text("value").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.lookupTableId, t.matchKey] }),
    foreignKey({
      columns: [t.workspaceId, t.lookupTableId],
      foreignColumns: [lookupTables.workspaceId, lookupTables.id],
    }).onDelete("cascade"),
  ],
);

/** A lookup's change log. `detail` holds a LookupChangeDetail from @backcast/core. */
export const lookupChanges = pgTable(
  "lookup_changes",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("lookup_changes_id_key"),
    lookupTableId: uuid("lookup_table_id").notNull(),
    action: text("action")
      .$type<"created" | "edited" | "imported" | "archived" | "restored">()
      .notNull(),
    detail: jsonb("detail").$type<unknown>().notNull(),
    changedBy: uuid("changed_by"),
    changedAt: instant("changed_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.lookupTableId],
      foreignColumns: [lookupTables.workspaceId, lookupTables.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (changed_by) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.changedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    index("lookup_changes_lookup").on(t.workspaceId, t.lookupTableId, t.changedAt.desc()),
  ],
);
