import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// Mirrors migrations/0075_workspace_deletion/up.sql. Only backcast_system reaches it.

/**
 * A deleted workspace's tombstone (ADR 0039): its id, who asked (an owner or a host) and when, and
 * when the purge started and finished. No name, slug, people or client data.
 */
export const workspaceDeletions = pgTable("workspace_deletions", {
  workspaceId: uuid("workspace_id").primaryKey(),
  origin: text("origin", { enum: ["owner", "host"] }).notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  purgedAt: timestamp("purged_at", { withTimezone: true }),
});
