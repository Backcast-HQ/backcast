import { foreignKey, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sessions } from "./auth.ts";
import { memberships } from "./tenancy.ts";

// Mirrors migrations/0125_workspace_sessions and 0126_session_handoffs (ADR 0063). Only
// backcast_system reaches them.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Sessions held to one workspace on one host, beside Better Auth's. */
export const workspaceSessions = pgTable(
  "workspace_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** SHA-256 of the cookie's token, hex. Never the token. */
    tokenHash: text("token_hash").notNull().unique("workspace_sessions_token_hash_key"),
    workspaceId: uuid("workspace_id").notNull(),
    userId: uuid("user_id").notNull(),
    host: text("host").notNull(),
    signInId: uuid("sign_in_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    createdAt: instant("created_at").notNull().defaultNow(),
    expiresAt: instant("expires_at").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.userId],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }).onDelete("cascade"),
    index("workspace_sessions_member").on(t.workspaceId, t.userId),
    index("workspace_sessions_sign_in").on(t.signInId),
    index("workspace_sessions_expiry").on(t.expiresAt),
  ],
);

/** Sign-ins on the shared host on their way to a custom domain: unspent, for two minutes at most. */
export const sessionHandoffs = pgTable(
  "session_handoffs",
  {
    /** SHA-256 of the token, hex. Never the token. */
    tokenHash: text("token_hash").primaryKey(),
    /** SHA-256 of the state the asking browser holds in a cookie on the custom domain, hex. */
    stateHash: text("state_hash").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    userId: uuid("user_id").notNull(),
    host: text("host").notNull(),
    signInId: uuid("sign_in_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    /** A path on that host. */
    returnPath: text("return_path").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    expiresAt: instant("expires_at").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.userId],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }).onDelete("cascade"),
    index("session_handoffs_member").on(t.workspaceId, t.userId),
    index("session_handoffs_sign_in").on(t.signInId),
  ],
);
