import {
  date,
  foreignKey,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { connections } from "./connections.ts";
import { users } from "./tenancy.ts";

// Mirrors migrations/0005_raw/up.sql. Partitioned by month on `date`: call
// ensure_month_partitions for a window before writing into it.

export const rawSchema = pgSchema("raw");

export const rawRecords = rawSchema.table(
  "records",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    stream: text("stream").notNull(),
    date: date("date").notNull(),
    rowKey: text("row_key").notNull(),
    groupKey: text("group_key"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    runId: uuid("run_id").notNull(),
    landedAt: timestamp("landed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.stream, t.date, t.rowKey] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

/**
 * One listing of a stream's live ids (migration 0102, ADR 0041). `heldReason` is set when its pass
 * was held; a held listing keeps its staged ids until it's released, replaced or 7 days old.
 */
export const rawLiveIdListings = rawSchema.table(
  "live_id_listings",
  {
    workspaceId: uuid("workspace_id").notNull(),
    id: uuid("id").primaryKey().defaultRandom(),
    connectionId: uuid("connection_id").notNull(),
    stream: text("stream").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    heldReason: text("held_reason"),
    releasedBy: uuid("released_by").references(() => users.id, { onDelete: "set null" }),
    releasedAt: timestamp("released_at", { withTimezone: true }),
  },
  (t) => [
    unique().on(t.workspaceId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

/** A listing's staged ids: an unlogged scratch table, gone with its listing. */
export const rawLiveIds = rawSchema.table(
  "live_ids",
  {
    workspaceId: uuid("workspace_id").notNull(),
    listingId: uuid("listing_id").notNull(),
    id: text("id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.listingId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.listingId],
      foreignColumns: [rawLiveIdListings.workspaceId, rawLiveIdListings.id],
    }).onDelete("cascade"),
  ],
);

/**
 * A stream row's key values as `row_key`: a JSON array, so no value can run into the next. Throws
 * on an empty key and on numbers that aren't safe integers, which don't stringify stably.
 */
export function rowKey(values: readonly (string | number)[]): string {
  if (values.length === 0) throw new Error("rowKey needs at least one key value");
  for (const value of values) {
    if (typeof value === "number" && !Number.isSafeInteger(value)) {
      throw new Error(`rowKey can't key on ${value}: use a string`);
    }
  }
  return JSON.stringify(values);
}
