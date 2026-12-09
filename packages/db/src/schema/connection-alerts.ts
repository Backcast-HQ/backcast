import { sql } from "drizzle-orm";
import {
  foreignKey,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { connections } from "./connections.ts";
import { users, workspaces } from "./tenancy.ts";

// Mirrors migrations/0030_connection_alerts/up.sql. The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Why a connection is down: its syncs fail, or a login needs someone to sign in again. */
export const CONNECTION_DOWN_REASONS = ["failing", "reauth"] as const;
export type ConnectionDownReason = (typeof CONNECTION_DOWN_REASONS)[number];

/** How an episode ended: healthy again, or paused and no longer watched. */
export const CONNECTION_ALERT_ENDS = ["recovered", "stopped"] as const;

/** One episode of a connection being down, and when its emails went out. */
export const connectionAlerts = pgTable(
  "connection_alerts",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("connection_alerts_id_key"),
    connectionId: uuid("connection_id").notNull(),
    reason: text("reason", { enum: CONNECTION_DOWN_REASONS }).notNull(),
    openedAt: instant("opened_at").notNull().defaultNow(),
    downSentAt: instant("down_sent_at"),
    closedAt: instant("closed_at"),
    closedAs: text("closed_as", { enum: CONNECTION_ALERT_ENDS }),
    recoveredSentAt: instant("recovered_sent_at"),
    checkedAt: instant("checked_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
    uniqueIndex("connection_alerts_open_idx")
      .on(t.workspaceId, t.connectionId)
      .where(sql`closed_at is null`),
  ],
);

/** One alert email sent to one person, so none goes twice. */
export const connectionAlertEmails = pgTable(
  "connection_alert_emails",
  {
    workspaceId: uuid("workspace_id").notNull(),
    alertId: uuid("alert_id").notNull(),
    kind: text("kind", { enum: ["down", "recovered"] }).notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sentAt: instant("sent_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.alertId, t.kind, t.userId] }),
    foreignKey({
      columns: [t.workspaceId, t.alertId],
      foreignColumns: [connectionAlerts.workspaceId, connectionAlerts.id],
    }).onDelete("cascade"),
  ],
);
