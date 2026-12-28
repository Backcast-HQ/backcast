import {
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sessions } from "./auth.ts";
import { ssoProviders } from "./sso.ts";
import { memberships } from "./tenancy.ts";

// Mirrors migrations/0125_workspace_sessions, 0126_session_handoffs (ADR 0063) and 0128_sso_sign_in
// (ADR 0064). Only backcast_system reaches them.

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
    /** The full sign-in it came from; null when an identity provider started it. */
    signInId: uuid("sign_in_id").references(() => sessions.id, { onDelete: "cascade" }),
    /** The identity provider that started it, and its session on the shared host if made from one. */
    providerId: uuid("provider_id"),
    parentId: uuid("parent_id").references((): AnyPgColumn => workspaceSessions.id, {
      onDelete: "cascade",
    }),
    createdAt: instant("created_at").notNull().defaultNow(),
    expiresAt: instant("expires_at").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.userId],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_sessions_provider",
      columns: [t.workspaceId, t.providerId],
      foreignColumns: [ssoProviders.workspaceId, ssoProviders.id],
    }).onDelete("cascade"),
    index("workspace_sessions_parent").on(t.parentId),
    index("workspace_sessions_provider_idx").on(t.workspaceId, t.providerId),
    index("workspace_sessions_member").on(t.workspaceId, t.userId),
    index("workspace_sessions_sign_in").on(t.signInId),
    index("workspace_sessions_expiry").on(t.expiresAt),
  ],
);

/** Sign-ins on their way to another host, or from an identity provider: unspent, for minutes at most. */
export const sessionHandoffs = pgTable(
  "session_handoffs",
  {
    /** SHA-256 of the token, hex. Never the token. */
    tokenHash: text("token_hash").primaryKey(),
    /** SHA-256 of the state the asking browser holds in a cookie on the custom domain, hex. */
    stateHash: text("state_hash").notNull(),
    workspaceId: uuid("workspace_id").notNull(),
    /** Whose sign-in it is; null for an identity provider's own answer, which names an address. */
    userId: uuid("user_id"),
    /** The address an identity provider vouched for, until it's settled who that is. */
    ssoEmail: text("sso_email"),
    /** When it did, carried from token to token: ten minutes is all any of them has. */
    ssoAnsweredAt: instant("sso_answered_at"),
    host: text("host").notNull(),
    /** The full sign-in it came from; null when an identity provider started it. */
    signInId: uuid("sign_in_id").references(() => sessions.id, { onDelete: "cascade" }),
    /** The identity provider that started it, and its session on the shared host if made from one. */
    providerId: uuid("provider_id"),
    parentId: uuid("parent_id").references((): AnyPgColumn => workspaceSessions.id, {
      onDelete: "cascade",
    }),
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
    foreignKey({
      name: "session_handoffs_provider",
      columns: [t.workspaceId, t.providerId],
      foreignColumns: [ssoProviders.workspaceId, ssoProviders.id],
    }).onDelete("cascade"),
    index("session_handoffs_member").on(t.workspaceId, t.userId),
    index("session_handoffs_sign_in").on(t.signInId),
  ],
);
