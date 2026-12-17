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

// Mirrors migrations/0022_platform_apps/up.sql, with 0025's Google clients, 0037's TikTok and LinkedIn apps, 0054's Klaviyo apps, 0069 dropping Google Ads developer tokens, 0077's Microsoft apps, 0095's Pinterest apps, 0096's Snapchat apps, 0097's Reddit apps, 0098's Amazon apps, 0099's Criteo apps and 0100's AdRoll apps. The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * What a workspace can add: a Google OAuth client, a Meta app, a Shopify app, a TikTok app, a
 * LinkedIn app, a Pinterest app, a Snapchat app, a Reddit app, a Login with Amazon client, a Criteo app, an AdRoll app, a Klaviyo OAuth app or a Microsoft app (whose sealed secret also
 * holds its Microsoft Advertising developer token). Google Ads needs none of its own: access belongs to the
 * Google client's Cloud project (Google retired developer tokens; 0069 dropped them).
 */
export const PLATFORM_APP_KINDS = [
  "google",
  "meta",
  "shopify",
  "tiktok",
  "linkedin",
  "klaviyo",
  "microsoft",
  "pinterest",
  "snapchat",
  "reddit",
  "amazon",
  "criteo",
  "adroll",
] as const;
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
    /** The OAuth client ID (Meta calls it the app ID). */
    clientId: text("client_id").notNull(),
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
