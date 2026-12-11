import { boolean, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users, workspaces } from "./tenancy.ts";

// Mirrors migrations/0059_operate_as/up.sql (ADR 0030). The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Why a session ended. */
export const OPERATE_AS_END_REASONS = ["ended", "expired", "link_unused", "hook_failed"] as const;
export type OperateAsEndReason = (typeof OPERATE_AS_END_REASONS)[number];

/** Sessions as a member, started by a plugin for its staff: the record of each one. */
export const operateAsSessions = pgTable(
  "operate_as_sessions",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedBy: text("started_by").notNull(),
    staffName: text("staff_name").notNull(),
    staffEmail: text("staff_email").notNull(),
    reason: text("reason").notNull(),
    write: boolean("write").notNull().default(false),
    startedAt: instant("started_at").notNull().defaultNow(),
    /** SHA-256 of the one-use link's token, hex. Never the token. */
    linkTokenHash: text("link_token_hash")
      .notNull()
      .unique("operate_as_sessions_link_token_hash_key"),
    linkExpiresAt: instant("link_expires_at").notNull(),
    redeemedAt: instant("redeemed_at"),
    redeemedIp: text("redeemed_ip"),
    redeemedUserAgent: text("redeemed_user_agent"),
    /** SHA-256 of the cookie's token, hex, set when the link is opened. Never the token. */
    sessionTokenHash: text("session_token_hash").unique(
      "operate_as_sessions_session_token_hash_key",
    ),
    expiresAt: instant("expires_at").notNull(),
    endedAt: instant("ended_at"),
    endReason: text("end_reason", { enum: OPERATE_AS_END_REASONS }),
    endNotifiedAt: instant("end_notified_at"),
  },
  (t) => [
    index("operate_as_sessions_workspace").on(t.workspaceId, t.startedAt),
    index("operate_as_sessions_running")
      .on(t.expiresAt)
      .where(sql`ended_at is null`),
    index("operate_as_sessions_unnotified")
      .on(t.endedAt)
      .where(sql`ended_at is not null and end_notified_at is null`),
  ],
);
