import { sql } from "drizzle-orm";
import {
  foreignKey,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { workspaces } from "./tenancy.ts";

// Mirrors migrations/0127_sso_providers and 0128_sso_sign_in (ADR 0064). Only backcast_system reaches these.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Identity providers, each a workspace's, set by a host's plugin. */
export const ssoProviders = pgTable(
  "sso_providers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    registeredBy: text("registered_by").notNull(),
    entityId: text("entity_id").notNull(),
    ssoUrl: text("sso_url").notNull(),
    /** PEM. */
    certificate: text("certificate").notNull(),
    defaultRole: text("default_role", { enum: ["member", "admin"] }).notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("sso_providers_workspace_id_id_key").on(t.workspaceId, t.id)],
);

/** The domains whose addresses a provider may vouch for: each is one provider's. */
export const ssoDomains = pgTable(
  "sso_domains",
  {
    domain: text("domain").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    providerId: uuid("provider_id").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.providerId],
      foreignColumns: [ssoProviders.workspaceId, ssoProviders.id],
    }).onDelete("cascade"),
    index("sso_domains_provider").on(t.workspaceId, t.providerId),
  ],
);

/** What an identity provider was asked and hasn't answered, for ten minutes. */
export const ssoRequests = pgTable(
  "sso_requests",
  {
    id: text("id").primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    providerId: uuid("provider_id").notNull(),
    stateHash: text("state_hash").notNull(),
    returnPath: text("return_path").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    expiresAt: instant("expires_at")
      .notNull()
      .default(sql`now() + interval '10 minutes'`),
  },
  (t) => [
    foreignKey({
      columns: [t.workspaceId, t.providerId],
      foreignColumns: [ssoProviders.workspaceId, ssoProviders.id],
    }).onDelete("cascade"),
    index("sso_requests_provider").on(t.workspaceId, t.providerId),
    index("sso_requests_expiry").on(t.expiresAt),
  ],
);

/**
 * Who left a workspace or was removed from it, by address (record_departure, as team.ts removes
 * them): its identity provider can't add them back. Cleared when they join by invitation.
 */
export const membershipDepartures = pgTable(
  "membership_departures",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    leftAt: instant("left_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.email] })],
);
