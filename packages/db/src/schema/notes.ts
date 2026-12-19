import {
  boolean,
  date,
  foreignKey,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { connections } from "./connections.ts";
import { brands, memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0108_brand_notes/up.sql (ADR 0053). The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A brand's notes: text pinned to a day (or a run of days), on the brand's charts or only on one
 * connection's (or campaign's). Internal unless `shared`. Deleted notes stay, with `deleted_at`.
 */
export const brandNotes = pgTable(
  "brand_notes",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("brand_notes_id_key"),
    brandId: uuid("brand_id").notNull(),
    startsOn: date("starts_on").notNull(),
    /** The last day of a run of days, inclusive; null for one day. */
    endsOn: date("ends_on"),
    body: text("body").notNull(),
    shared: boolean("shared").notNull().default(false),
    connectionId: uuid("connection_id"),
    /** One of the connection's campaigns, by the platform's id. */
    campaignId: text("campaign_id"),
    createdBy: uuid("created_by"),
    updatedBy: uuid("updated_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
    deletedAt: instant("deleted_at"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.brandId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.brandId, connections.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (created_by) and (updated_by) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    foreignKey({
      columns: [t.workspaceId, t.updatedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    index("brand_notes_days").on(t.workspaceId, t.brandId, t.startsOn),
  ],
);

/** A note's change log. `detail` holds a NoteChangeDetail from @backcast/core. */
export const brandNoteChanges = pgTable(
  "brand_note_changes",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("brand_note_changes_id_key"),
    noteId: uuid("note_id").notNull(),
    action: text("action").$type<"created" | "edited" | "deleted">().notNull(),
    detail: jsonb("detail").$type<unknown>().notNull(),
    changedBy: uuid("changed_by"),
    changedAt: instant("changed_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.noteId],
      foreignColumns: [brandNotes.workspaceId, brandNotes.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (changed_by) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.changedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    index("brand_note_changes_note").on(t.workspaceId, t.noteId, t.changedAt),
  ],
);
