import { foreignKey, index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./tenancy.ts";

// Mirrors migrations/0127_sso_providers/up.sql (ADR 0064). Only backcast_system reaches these.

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
