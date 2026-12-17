import {
  boolean,
  char,
  date,
  foreignKey,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { FieldPickFields, PickStatus } from "@backcast/core";
import { connections } from "./connections.ts";
import { memberships, workspaces } from "./tenancy.ts";
import { whSchema } from "./wh.ts";

// Mirrors migrations/0087_source_fields/up.sql and 0090_pick_family_metrics (ADR 0044). The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * The fields a team picked on a connection: one dimension, two to four landed together, or one
 * metric. The connection's config `picks` lists those that land (every status but paused).
 */
export const connectionFieldPicks = pgTable(
  "connection_field_picks",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").notNull(),
    pickKey: text("pick_key").notNull(),
    fields: jsonb("fields").$type<FieldPickFields>().notNull(),
    /** A one-field pick's Backcast key; null for a combination. */
    key: text("key"),
    status: text("status").$type<PickStatus>().notNull().default("backfilling"),
    cadenceHours: integer("cadence_hours"),
    overlapMetrics: text("overlap_metrics").array().notNull().default([]),
    /**
     * A dimension pick's family metrics, by the Backcast key each lands as in the standard stream
     * to the platform id its rows carry (migration 0090): what a query regroups by this pick.
     */
    familyMetrics: jsonb("family_metrics").$type<Record<string, string>>().notNull().default({}),
    /** A member of this workspace; set null (only that column) when they leave. */
    pickedBy: uuid("picked_by"),
    pickedAt: instant("picked_at").notNull().defaultNow(),
    lastSeenAt: instant("last_seen_at"),
    missingSince: instant("missing_since"),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.pickKey] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (picked_by) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.pickedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);

/**
 * Picked fields' long rows: one metric's value for a pick's dimension values on a day, or a
 * `distinct` metric's ISO week or month dated on its first day. Partitioned by month on `date`:
 * call ensure_month_partitions before writing a window. A re-cut: never summed with its base.
 */
export const pickedDaily = whSchema.table(
  "picked_daily",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    date: date("date").notNull(),
    period: text("period").$type<"day" | "week" | "month">().notNull(),
    pickKey: text("pick_key").notNull(),
    dims: jsonb("dims").$type<Record<string, string | null>>().notNull(),
    dimsKey: text("dims_key").notNull(),
    folded: boolean("folded").notNull().default(false),
    metric: text("metric").notNull(),
    amount: numeric("amount").notNull(),
    currency: char("currency", { length: 3 }),
    sourceTz: text("source_tz").notNull(),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({
      columns: [t.workspaceId, t.connectionId, t.date, t.period, t.pickKey, t.dimsKey, t.metric],
    }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

/** Picked attributes of a record stream's records: a text value or an amount, never both. */
export const pickedRecordFields = whSchema.table(
  "picked_record_fields",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    stream: text("stream").notNull(),
    recordId: text("record_id").notNull(),
    field: text("field").notNull(),
    textValue: text("text_value"),
    amount: numeric("amount"),
    currency: char("currency", { length: 3 }),
    runId: uuid("run_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.stream, t.recordId, t.field] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);
