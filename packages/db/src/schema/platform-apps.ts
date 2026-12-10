import {
  foreignKey,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0022_platform_apps/up.sql, with 0025's Google clients and 0037's TikTok apps. The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * What a workspace can add: a Google OAuth client, a Meta app, a Shopify app, a TikTok app, or a
 * Google Ads developer token (which has no public id). Migration 0037 already lets the table hold
 * `linkedin`; it joins this list with the LinkedIn connector, and until then the app writes none
 * and the Apps page, which shows one card per listed kind, shows none.
 */
export const PLATFORM_APP_KINDS = ["google", "meta", "shopify", "tiktok", "google-ads"] as const;
export type PlatformAppKind = (typeof PLATFORM_APP_KINDS)[number];

/** A workspace's own platform apps. The secret is sealed; only the server ever opens it. */
export const platformApps = pgTable(
  "platform_apps",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("platform_apps_id_key"),
    kind: text("kind", { enum: PLATFORM_APP_KINDS }).notNull(),
    label: text("label").notNull(),
    /** The OAuth client ID (Meta calls it the app ID); null for a developer token. */
    clientId: text("client_id"),
    /** Vault ciphertext. Never log it or send it to the browser. */
    sealed: text("sealed").notNull(),
    /** A member of this workspace; set null (only this column) when they leave. */
    createdBy: uuid("created_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique("platform_apps_workspace_id_kind_client_id_key").on(t.workspaceId, t.kind, t.clientId),
    // ON DELETE SET NULL (created_by) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);
