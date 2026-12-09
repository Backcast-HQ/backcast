import {
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { apiKeys } from "./api-keys.ts";
import { workspaces } from "./tenancy.ts";

// Mirrors migrations/0016_query_logs/up.sql. The drift test fails if the two disagree.

/** One row per authenticated API query: field names and timings, never values (ADR 0004). */
export const queryLogs = pgTable(
  "query_logs",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull(),
    keyId: text("key_id").notNull(),
    clientId: uuid("client_id"),
    status: smallint("status").notNull(),
    errorCode: text("error_code"),
    metrics: text("metrics").array().notNull().default([]),
    options: text("options").array().notNull().default([]),
    granularity: text("granularity", { enum: ["day", "week", "month", "total"] }),
    days: integer("days"),
    rowCount: integer("row_count"),
    durationMs: integer("duration_ms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.keyId],
      foreignColumns: [apiKeys.workspaceId, apiKeys.keyId],
    }).onDelete("cascade"),
    index("query_logs_created").on(t.createdAt),
    index("query_logs_key").on(t.workspaceId, t.keyId, t.createdAt),
  ],
);
