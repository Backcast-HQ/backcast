import { foreignKey, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { TARGET_VISIBILITIES } from "./goals.ts";
import { clients, memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0012_api_keys/up.sql. The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Query API keys. Only a hash of the secret is stored; the secret is shown once. */
export const apiKeys = pgTable(
  "api_keys",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    keyId: text("key_id").notNull().unique("api_keys_key_id_key"),
    name: text("name").notNull(),
    /** Null: every client in the workspace. */
    clientId: uuid("client_id"),
    secretHash: text("secret_hash").notNull(),
    /** A member of this workspace; set null (only this column) when they leave. */
    createdBy: uuid("created_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    lastUsedAt: instant("last_used_at"),
    revokedAt: instant("revoked_at"),
    /** Which targets this key's queries may return (ADR 0011): `client` only, or `internal` too. */
    targetVisibility: text("target_visibility", { enum: TARGET_VISIBILITIES })
      .notNull()
      .default("client"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.keyId] }),
    foreignKey({
      columns: [t.workspaceId, t.clientId],
      foreignColumns: [clients.workspaceId, clients.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (created_by) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.createdBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);
