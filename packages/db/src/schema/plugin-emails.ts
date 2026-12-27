import { sql } from "drizzle-orm";
import { index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./tenancy.ts";

// Mirrors migrations/0103_plugin_emails/up.sql and 0121_outside_email. Only backcast_system
// reaches these.

/** The audiences a plugin's email can go to. */
export const PLUGIN_EMAIL_AUDIENCES = ["owners", "members", "user", "outside"] as const;
export type PluginEmailAudience = (typeof PLUGIN_EMAIL_AUDIENCES)[number];

/** What came of a plugin's send. */
export const PLUGIN_EMAIL_RESULTS = ["sent", "failed", "limited", "off", "not_needed"] as const;
export type PluginEmailResult = (typeof PLUGIN_EMAIL_RESULTS)[number];

/** One row per email a plugin asked to send (CR-22): who it was for and what came of it. */
export const pluginEmails = pgTable(
  "plugin_emails",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    plugin: text("plugin").notNull(),
    kind: text("kind").notNull(),
    audience: text("audience", { enum: PLUGIN_EMAIL_AUDIENCES }).notNull(),
    recipients: uuid("recipients").array().notNull().default([]),
    failed: uuid("failed").array().notNull().default([]),
    /** Addresses outside the workspace, as keyed hashes (ADR 0059): never the address. */
    outside: text("outside").array().notNull().default([]),
    outsideFailed: text("outside_failed").array().notNull().default([]),
    result: text("result", { enum: PLUGIN_EMAIL_RESULTS }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("plugin_emails_kind").on(t.plugin, t.kind, t.createdAt),
    index("plugin_emails_workspace").on(t.workspaceId, t.createdAt),
    index("plugin_emails_outside")
      .on(t.createdAt)
      .where(sql`audience = 'outside'`),
  ],
);

/** One address outside the workspace a plugin has emailed, by its keyed hash, per kind of email. */
export const outsideRecipients = pgTable(
  "outside_recipients",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    /** The public half of its unsubscribe link's token. */
    id: text("id").primaryKey(),
    plugin: text("plugin").notNull(),
    kind: text("kind").notNull(),
    addressHash: text("address_hash").notNull(),
    secretHash: text("secret_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
  },
  (t) => [unique().on(t.workspaceId, t.plugin, t.kind, t.addressHash)],
);
