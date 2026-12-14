import { foreignKey, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0081_hidden_connectors/up.sql. The drift test fails if the two disagree.

/**
 * The connectors a workspace has hidden from its "Add a connection" screens. A row means hidden;
 * none means shown. Connections already made with one keep syncing and showing.
 */
export const hiddenConnectors = pgTable(
  "hidden_connectors",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** The connector's id, as connections.provider has it. */
    provider: text("provider").notNull(),
    /** A member of this workspace; set null (only this column) when they leave. */
    hiddenBy: uuid("hidden_by"),
    hiddenAt: timestamp("hidden_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.provider] }),
    // ON DELETE SET NULL (hidden_by) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.hiddenBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);
