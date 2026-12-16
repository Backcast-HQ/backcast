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

// Mirrors migrations/0079_blends/up.sql, 0084_source_migration (ADR 0042) and 0088_blend_units
// (ADR 0044). The drift test fails
// if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A brand's blends, or a workspace's templates (null `brand_id`). `definition` holds a
 * BlendDefinition from @backcast/core, written only after that schema accepts it.
 */
export const blends = pgTable(
  "blends",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("blends_id_key"),
    /** Null: a workspace template, which brands copy. */
    brandId: uuid("brand_id"),
    key: text("key").notNull(),
    label: text("label").notNull(),
    direction: text("direction").$type<"up" | "down" | "neutral">().notNull(),
    /** What its value is in (migration 0088). Null only on a sum or ratio saved without one. */
    unit: text("unit").$type<"count" | "currency" | "percent" | "ratio" | "seconds">(),
    definition: jsonb("definition").$type<unknown>().notNull(),
    /** The ready-made blend it was accepted from, for the record only. */
    templateKey: text("template_key"),
    archivedAt: instant("archived_at"),
    /** Members of this workspace; each set null (only that column) when they leave. */
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique("blends_workspace_id_brand_id_key_key")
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

/** A blend's change log. `detail` holds a BlendChangeDetail from @backcast/core. */
export const blendChanges = pgTable(
  "blend_changes",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("blend_changes_id_key"),
    blendId: uuid("blend_id").notNull(),
    action: text("action").$type<"created" | "edited" | "archived" | "restored">().notNull(),
    detail: jsonb("detail").$type<unknown>().notNull(),
    changedBy: uuid("changed_by"),
    changedAt: instant("changed_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.blendId],
      foreignColumns: [blends.workspaceId, blends.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (changed_by) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.changedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    index("blend_changes_blend").on(t.workspaceId, t.blendId, t.changedAt.desc()),
  ],
);

/** Ready-made blends offered to a brand. `blend` holds a BlendInput from @backcast/core. */
export const blendOffers = pgTable(
  "blend_offers",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("blend_offers_id_key"),
    brandId: uuid("brand_id").notNull(),
    templateKey: text("template_key"),
    origin: text("origin").$type<"setup" | "migration">().notNull(),
    key: text("key").notNull(),
    blend: jsonb("blend").$type<unknown>().notNull(),
    status: text("status").$type<"open" | "accepted" | "declined">().notNull().default("open"),
    offeredAt: instant("offered_at").notNull().defaultNow(),
    decidedBy: uuid("decided_by"),
    decidedAt: instant("decided_at"),
    blendId: uuid("blend_id"),
    /** An OfferReplaces from @backcast/core: the old metric a migration offer stands in for. */
    replaces: jsonb("replaces").$type<unknown>(),
    /** An OfferPrevious from @backcast/core: that old metric's value when the offer was made. */
    previous: jsonb("previous").$type<unknown>(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique("blend_offers_workspace_id_brand_id_key_key").on(t.workspaceId, t.brandId, t.key),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (decided_by) and (blend_id) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.decidedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    foreignKey({
      columns: [t.workspaceId, t.blendId],
      foreignColumns: [blends.workspaceId, blends.id],
    }),
  ],
);
