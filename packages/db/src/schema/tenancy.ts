import {
  boolean,
  char,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// Mirrors migrations/0001_tenancy/up.sql (and 0018's business type, 0019's lead events, 0030's connection alerts). The drift test fails if the
// two disagree.

/** What kind of business a brand is. */
export const BUSINESS_TYPES = ["online_store", "lead_generation", "both"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  defaultCurrency: char("default_currency", { length: 3 }).notNull().default("USD"),
  defaultTimeZone: text("default_time_zone").notNull().default("UTC"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique("users_email_key"),
  name: text("name"),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const MEMBERSHIP_ROLES = ["owner", "admin", "member"] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export const memberships = pgTable(
  "memberships",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: MEMBERSHIP_ROLES }).notNull(),
    /** Whether an owner or admin gets connection alert emails (migration 0030). Their own choice. */
    connectionAlerts: boolean("connection_alerts").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index("memberships_user_id_idx").on(t.userId),
  ],
);

export const brands = pgTable(
  "brands",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique(),
    name: text("name").notNull(),
    reportingTimeZone: text("reporting_time_zone").notNull(),
    reportingCurrency: char("reporting_currency", { length: 3 }).notNull(),
    /** What kind of business it is; the Overview starts from the tiles that fit (ADR 0012). */
    businessType: text("business_type", { enum: BUSINESS_TYPES }).notNull().default("online_store"),
    /** GA4 key event names that count as its leads; none chosen means leads has no source. */
    leadEvents: text("lead_events").array().notNull().default([]),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.id] })],
);
