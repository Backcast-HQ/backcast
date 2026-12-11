import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Mirrors migrations/0048_rate_limits/up.sql. Only backcast_system reaches these rows.

/** One limited key's attempts in its current fixed window (see src/rate-limits.ts). */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    count: integer("count").notNull(),
  },
  (t) => [index("rate_limits_expires_at_idx").on(t.expiresAt)],
);
