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

// Mirrors migrations/0086_custom_metrics (ADR 0044, Decision 9). The drift test fails if the two
// disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A brand's custom metrics, or a workspace's templates (null `brand_id`). One that reads one source
 * is asked for as `metric.<key>@<source>`; one that reads several has no source and is asked for as
 * `metric.<key>` (ADR 0045, migration 0091). `definition` holds a CustomMetricDefinition from
 * @backcast/core, written only after that schema and the semantic layer's check accept it.
 */
export const customMetrics = pgTable(
  "custom_metrics",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("custom_metrics_id_key"),
    /** Null: a workspace template, which brands copy. */
    brandId: uuid("brand_id"),
    key: text("key").notNull(),
    /**
     * The one source it reads, a provider or a connection's id, or null when it reads several. It
     * never changes.
     */
    source: text("source"),
    label: text("label").notNull(),
    unit: text("unit").$type<"count" | "currency" | "percent" | "ratio" | "seconds">().notNull(),
    direction: text("direction").$type<"up" | "down" | "neutral">().notNull(),
    definition: jsonb("definition").$type<unknown>().notNull(),
    archivedAt: instant("archived_at"),
    /** Members of this workspace; each set null (only that column) when they leave. */
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique("custom_metrics_workspace_id_brand_id_key_key")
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

/** A custom metric's change log. `detail` holds a CustomMetricChangeDetail from @backcast/core. */
export const customMetricChanges = pgTable(
  "custom_metric_changes",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("custom_metric_changes_id_key"),
    customMetricId: uuid("custom_metric_id").notNull(),
    action: text("action").$type<"created" | "edited" | "archived" | "restored">().notNull(),
    detail: jsonb("detail").$type<unknown>().notNull(),
    changedBy: uuid("changed_by"),
    changedAt: instant("changed_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.customMetricId],
      foreignColumns: [customMetrics.workspaceId, customMetrics.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (changed_by) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.changedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    index("custom_metric_changes_metric").on(t.workspaceId, t.customMetricId, t.changedAt.desc()),
  ],
);
