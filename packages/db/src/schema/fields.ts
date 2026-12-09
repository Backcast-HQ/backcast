import {
  boolean,
  foreignKey,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { brands, workspaces } from "./tenancy.ts";

// Mirrors migrations/0026_custom_dimensions/up.sql. The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A brand's custom fields (ADR 0014), or a workspace's templates (null `brand_id`). `rules` and
 * `fallback` hold `FieldRule[]` and `FieldOutput | null` from @backcast/core, written only after
 * that schema accepts them.
 */
export const customDimensions = pgTable(
  "custom_dimensions",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("custom_dimensions_id_key"),
    /** Null: a workspace template every brand without its own field of this key uses. */
    brandId: uuid("brand_id"),
    key: text("key").notNull(),
    label: text("label").notNull(),
    rules: jsonb("rules").$type<unknown>().notNull().default([]),
    fallback: jsonb("fallback").$type<unknown>(),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique("custom_dimensions_workspace_id_brand_id_key_key")
      .on(t.workspaceId, t.brandId, t.key)
      .nullsNotDistinct(),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
  ],
);
