import { smallint, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Mirrors migrations/0118_setup_code/up.sql. Only backcast_system reaches this row.

/** The first account's setup code, as a hash: one row while the install has no users. */
export const setupCode = pgTable("setup_code", {
  id: smallint("id").primaryKey().default(1),
  codeHash: text("code_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
