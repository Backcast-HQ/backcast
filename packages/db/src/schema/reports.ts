import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { brands, memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0035_reports/up.sql, 0044_report_versions and 0046_report_templates (ADR
// 0019). The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A brand's saved reports. `definition` holds a ReportDefinition from @backcast/reporting, written
 * only after that schema accepts it.
 */
export const reports = pgTable(
  "reports",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("reports_id_key"),
    brandId: uuid("brand_id").notNull(),
    name: text("name").notNull(),
    definition: jsonb("definition").$type<unknown>().notNull(),
    /** The version readers see; null until the first publish. Name and definition are the draft. */
    publishedVersion: integer("published_version"),
    /** The starter it began from, for the record only. */
    templateKey: text("template_key"),
    /** Members of this workspace; each set null (only that column) when they leave. */
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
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
    index("reports_brand").on(t.workspaceId, t.brandId, t.updatedAt.desc()),
  ],
);

/**
 * A report's history (ADR 0019 amendment): every save of the draft and every publish. `version` is
 * the number a publish made, null for a draft save.
 */
export const reportVersions = pgTable(
  "report_versions",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("report_versions_id_key"),
    reportId: uuid("report_id").notNull(),
    version: integer("version"),
    name: text("name").notNull(),
    definition: jsonb("definition").$type<unknown>().notNull(),
    savedBy: uuid("saved_by"),
    savedAt: instant("saved_at").notNull().defaultNow(),
    restoredFrom: uuid("restored_from"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.reportId],
      foreignColumns: [reports.workspaceId, reports.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (saved_by) and (restored_from) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.savedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    foreignKey({
      columns: [t.workspaceId, t.restoredFrom],
      foreignColumns: [t.workspaceId, t.id],
    }),
    uniqueIndex("report_versions_version")
      .on(t.workspaceId, t.reportId, t.version)
      .where(sql`version is not null`),
    index("report_versions_report").on(t.workspaceId, t.reportId, t.savedAt.desc()),
  ],
);

/**
 * A workspace's saved templates (ADR 0019, "Saved templates"): a page (`tab`, one tab) or a whole
 * `report`. `definition` is a whole ReportDefinition, written only after that schema accepts it.
 */
export const reportTemplates = pgTable(
  "report_templates",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("report_templates_id_key"),
    kind: text("kind").$type<"report" | "tab">().notNull(),
    name: text("name").notNull(),
    /** What it's for; empty when not given. */
    purpose: text("purpose").notNull().default(""),
    definition: jsonb("definition").$type<unknown>().notNull(),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    // ON DELETE SET NULL (created_by) and (updated_by) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    foreignKey({
      columns: [t.workspaceId, t.updatedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    index("report_templates_name").on(t.workspaceId, t.kind, t.name),
  ],
);
