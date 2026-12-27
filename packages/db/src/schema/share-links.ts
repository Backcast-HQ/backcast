import {
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { brands, memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0036_share_links/up.sql and 0045_share_saved_reports (ADR 0020), and
// 0120_plugin_share_links (ADR 0059). The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** What a share link can open. A new kind is a new value here and in the table's check. */
export const SHARE_VIEW_KINDS = ["brand_report", "brand_overview", "saved_report"] as const;
export type ShareViewKind = (typeof SHARE_VIEW_KINDS)[number];

/** Read-only share links. A hash of the secret finds them; the token is kept sealed to copy again. */
export const shareLinks = pgTable(
  "share_links",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    linkId: text("link_id").notNull().unique("share_links_link_id_key"),
    brandId: uuid("brand_id").notNull(),
    viewKind: text("view_kind", { enum: SHARE_VIEW_KINDS }).notNull(),
    viewId: uuid("view_id").notNull(),
    controls: jsonb("controls").$type<Record<string, unknown>>().notNull().default({}),
    label: text("label"),
    secretHash: text("secret_hash").notNull(),
    /** The token, as vault ciphertext, to copy again. Never log it or send it to the browser. */
    tokenSealed: text("token_sealed").notNull(),
    /** A member of this workspace; set null (only this column) when they leave, once revoked. */
    createdBy: uuid("created_by"),
    /** The plugin that made it (ADR 0059), by name; then it has no member. */
    plugin: text("plugin"),
    createdAt: instant("created_at").notNull().defaultNow(),
    expiresAt: instant("expires_at"),
    revokedAt: instant("revoked_at"),
    viewCount: integer("view_count").notNull().default(0),
    lastViewedAt: instant("last_viewed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.linkId] }),
    index("share_links_view").on(t.workspaceId, t.brandId, t.viewKind, t.viewId),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (created_by) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);
