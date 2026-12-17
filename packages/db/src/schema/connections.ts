import {
  boolean,
  char,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { brands, workspaces } from "./tenancy.ts";

// Mirrors migrations/0004_connections/up.sql. The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const connections = pgTable(
  "connections",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique(),
    brandId: uuid("brand_id").notNull(),
    provider: text("provider").notNull(),
    externalAccountId: text("external_account_id").notNull(),
    name: text("name").notNull(),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    accountTimeZone: text("account_time_zone"),
    accountCurrency: char("account_currency", { length: 3 }),
    enabled: boolean("enabled").notNull().default(true),
    inReports: boolean("in_reports").notNull().default(true),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
    /**
     * When a person removed it (migration 0033): off everywhere at once, while a worker job deletes
     * its data and then the connection. Null for every connection in use.
     */
    removedAt: instant("removed_at"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    unique().on(t.workspaceId, t.brandId, t.provider, t.externalAccountId),
    // The target of connection_logins' provider-checked reference (migration 0010).
    unique("connections_workspace_id_id_provider_key").on(t.workspaceId, t.id, t.provider),
    // The target of effort_links' same-brand reference (migration 0014).
    unique("connections_workspace_id_brand_id_id_key").on(t.workspaceId, t.brandId, t.id),
  ],
);

export const SYNC_STATUSES = ["ok", "failing", "reauth_required", "quota_exhausted"] as const;

/**
 * Why a stream's last run failed, as a fixed code (migration 0031). The app words each one; the
 * error's own message is never stored, since platform errors can quote data or tokens.
 */
export const SYNC_ERRORS = [
  "no_login",
  "access_denied",
  "platform_unavailable",
  "platform_refused",
  "bad_data",
  "held",
  "config",
  "no_time_zone",
  "warehouse",
  "unknown",
] as const;
export type SyncError = (typeof SYNC_ERRORS)[number];

export const syncState = pgTable(
  "sync_state",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    stream: text("stream").notNull(),
    cursor: text("cursor"),
    backfilledFrom: date("backfilled_from"),
    lastSuccessAt: instant("last_success_at"),
    status: text("status", { enum: SYNC_STATUSES }).notNull().default("ok"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    notBefore: instant("not_before"),
    lastFullAt: instant("last_full_at"),
    /** The newest reporting day clean syncs have made complete (migration 0013). Never moves back. */
    completeThrough: date("complete_through"),
    /** Why the last run failed (migration 0031): set by a failure, cleared by a clean run. */
    lastError: text("last_error", { enum: SYNC_ERRORS }),
    lastErrorAt: instant("last_error_at"),
    /** When the last live-id listing finished and started (migration 0102, ADR 0041). */
    liveIdsAt: instant("live_ids_at"),
    liveIdsTriedAt: instant("live_ids_tried_at"),
    /** Why the last live-id pass was held, cleared by the next one that isn't. */
    liveIdsHeld: text("live_ids_held"),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.stream] }),
    foreignKey({
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.id],
    }).onDelete("cascade"),
  ],
);

// Mirrors migrations/0010_logins/up.sql (ADR 0010). Migration 0011 dropped connection_credentials:
// credentials live on logins.

export const LOGIN_STATUSES = ["ok", "reauth_required"] as const;

/** One authorization with a platform, owned by the workspace. Holds no credentials itself. */
export const logins = pgTable(
  "logins",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique(),
    provider: text("provider").notNull(),
    label: text("label").notNull(),
    /** The platform's id for the person, or a keyed fingerprint of the credentials. */
    identityKey: text("identity_key").notNull(),
    status: text("status", { enum: LOGIN_STATUSES }).notNull().default("ok"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
    /** The scopes its sign-in granted, as the platform listed them; null where it didn't say (0080). */
    grantedScopes: text("granted_scopes").array(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique("logins_workspace_id_provider_identity_key_key").on(
      t.workspaceId,
      t.provider,
      t.identityKey,
    ),
    unique("logins_workspace_id_id_provider_key").on(t.workspaceId, t.id, t.provider),
  ],
);

/** A login's sealed credentials, read only by the worker through the SDK's CredentialStore. */
export const loginCredentials = pgTable(
  "login_credentials",
  {
    workspaceId: uuid("workspace_id").notNull(),
    loginId: uuid("login_id").notNull(),
    /** Vault ciphertext. Never log it or send it to the browser. */
    sealed: text("sealed").notNull(),
    expiresAt: instant("expires_at"),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.loginId] }),
    foreignKey({
      columns: [t.workspaceId, t.loginId],
      foreignColumns: [logins.workspaceId, logins.id],
    }).onDelete("cascade"),
  ],
);

/** Which logins reach a connection's account, tried lowest priority first. */
export const connectionLogins = pgTable(
  "connection_logins",
  {
    workspaceId: uuid("workspace_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    loginId: uuid("login_id").notNull(),
    provider: text("provider").notNull(),
    priority: integer("priority").notNull(),
    lastOkAt: instant("last_ok_at"),
    failures: integer("failures").notNull().default(0),
    notBefore: instant("not_before"),
    /** The error class of the last failure, never its message. */
    lastError: text("last_error"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.loginId] }),
    // DEFERRABLE INITIALLY IMMEDIATE in the migration, which Drizzle can't express: two links can
    // swap priorities in one transaction, and it can't be an ON CONFLICT target.
    unique("connection_logins_priority_key").on(t.workspaceId, t.connectionId, t.priority),
    foreignKey({
      columns: [t.workspaceId, t.connectionId, t.provider],
      foreignColumns: [connections.workspaceId, connections.id, connections.provider],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.loginId, t.provider],
      foreignColumns: [logins.workspaceId, logins.id, logins.provider],
    }).onDelete("cascade"),
    index("connection_logins_login_idx").on(t.workspaceId, t.loginId),
  ],
);
