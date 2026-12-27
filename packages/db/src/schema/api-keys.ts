import { sql } from "drizzle-orm";
import {
  boolean,
  foreignKey,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { TARGET_VISIBILITIES } from "./goals.ts";
import { brands, memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0012_api_keys/up.sql (and 0082's purpose, 0095's can_draft). The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** What a key is for: any query API use, or the workspace's MCP key. */
export const API_KEY_PURPOSES = ["api", "mcp"] as const;
export type ApiKeyPurpose = (typeof API_KEY_PURPOSES)[number];

/** Query API keys. Only a hash of the secret is stored; the secret is shown once. */
export const apiKeys = pgTable(
  "api_keys",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    keyId: text("key_id").notNull().unique("api_keys_key_id_key"),
    name: text("name").notNull(),
    /** Null: every brand in the workspace. */
    brandId: uuid("brand_id"),
    secretHash: text("secret_hash").notNull(),
    /** A member of this workspace; set null (only this column) when they leave, once revoked. */
    createdBy: uuid("created_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    lastUsedAt: instant("last_used_at"),
    revokedAt: instant("revoked_at"),
    /** Which targets this key's queries may return (ADR 0012): `shared` only, or `internal` too. */
    targetVisibility: text("target_visibility", { enum: TARGET_VISIBILITIES })
      .notNull()
      .default("shared"),
    /** `mcp`: the workspace's MCP key, made and revoked on the MCP tab (migration 0082). */
    purpose: text("purpose", { enum: API_KEY_PURPOSES }).notNull().default("api"),
    /** Its MCP client may make drafts for `created_by` to accept in the app (ADR 0037). */
    canDraft: boolean("can_draft").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.keyId] }),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    // At most one live MCP key per workspace.
    uniqueIndex("api_keys_one_live_mcp")
      .on(t.workspaceId)
      .where(sql`purpose = 'mcp' and revoked_at is null`),
    // ON DELETE SET NULL (created_by) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);
