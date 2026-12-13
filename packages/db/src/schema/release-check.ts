import { smallint, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Mirrors migrations/0058_release_check/up.sql. Only backcast_system reaches this row.

/** What the daily update check last found: one row for the whole install (see src/releases.ts). */
export const releaseCheck = pgTable("release_check", {
  id: smallint("id").primaryKey().default(1),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  latestVersion: text("latest_version").notNull(),
  securityVersion: text("security_version"),
  securityEmailedVersion: text("security_emailed_version"),
});
