import { sql } from "drizzle-orm";
import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./tenancy.ts";

// Mirrors migrations/0074_sync_runs/up.sql. The drift test fails if the two disagree.

/** Where a run of a connection's sync job stands. */
export const SYNC_RUN_STATES = ["running", "succeeded", "failed"] as const;
export type SyncRunState = (typeof SYNC_RUN_STATES)[number];

/** One row per run of a connection's sync job, kept 35 days after it ends. */
export const syncRuns = pgTable(
  "sync_runs",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    /** Not a foreign key: a removed connection's runs stay until the sweep. */
    connectionId: uuid("connection_id").notNull(),
    state: text("state", { enum: SYNC_RUN_STATES }).notNull().default("running"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("sync_runs_workspace").on(t.workspaceId, t.finishedAt),
    index("sync_runs_finished_at").on(t.finishedAt),
    index("sync_runs_unfinished")
      .on(t.startedAt)
      .where(sql`finished_at is null`),
  ],
);
