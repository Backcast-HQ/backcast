import {
  type AnyPgColumn,
  boolean,
  char,
  customType,
  foreignKey,
  integer,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { SignupSource } from "@backcast/core/signup-source";

// Mirrors migrations/0001_tenancy/up.sql (and 0018's business type, 0019's lead events, 0030's connection alerts, 0055's walkthrough, 0057's brand theme, 0060's last active, 0073's sign-up source, 0075's deletion, 0082's MCP switch, 0122's brand scopes, 0128's accounts a provider made). The drift test fails if the
// two disagree.

/** What kind of business a brand is. */
export const BUSINESS_TYPES = ["online_store", "lead_generation", "both"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];
/** Which CallRail calls count as a brand's leads (ADR 0049); `none` counts none. */
export const LEAD_CALL_RULES = [
  "none",
  "all_calls",
  "first_time_calls",
  "answered_first_time_calls",
  "qualified_calls",
] as const;
export type LeadCallRule = (typeof LEAD_CALL_RULES)[number];
/** Which CallRail form submissions count as a brand's leads (ADR 0049); `none` counts none. */
export const LEAD_FORM_RULES = [
  "none",
  "all_submissions",
  "first_time_submissions",
  "qualified_submissions",
] as const;
export type LeadFormRule = (typeof LEAD_FORM_RULES)[number];

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  defaultCurrency: char("default_currency", { length: 3 }).notNull().default("USD"),
  defaultTimeZone: text("default_time_zone").notNull().default("UTC"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Deletion (ADR 0039, migration 0075): when it was asked; null when none is scheduled. */
  deletionRequestedAt: timestamp("deletion_requested_at", { withTimezone: true }),
  deletionOrigin: text("deletion_origin", { enum: ["owner", "host"] }),
  /** The owner who asked; null for a host, or once their account is gone. */
  deletionRequestedBy: uuid("deletion_requested_by").references((): AnyPgColumn => users.id, {
    onDelete: "set null",
  }),
  /** When the purge may start. The workspace is locked until then. */
  deleteAfter: timestamp("delete_after", { withTimezone: true }),
  /** When the owners were emailed that deletion is scheduled. */
  deletionAnnouncedAt: timestamp("deletion_announced_at", { withTimezone: true }),
  /** When the purge started: from then on it can't be canceled. */
  deletionStartedAt: timestamp("deletion_started_at", { withTimezone: true }),
  /** Whether /mcp answers this workspace's API keys (migration 0082). Off for new workspaces. */
  mcpEnabled: boolean("mcp_enabled").notNull().default(false),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique("users_email_key"),
  name: text("name"),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** When they closed the first-login walkthrough (migration 0055). Null: it opens by itself. */
  walkthroughSeenAt: timestamp("walkthrough_seen_at", { withTimezone: true }),
  /**
   * The first-touch UTM parameters on their sign-up page's URL (migration 0073), or null. Shown
   * nowhere; a host reads it with signupSource.
   */
  signupSource: jsonb("signup_source").$type<SignupSource>(),
  /** Made by a workspace's identity provider (ADR 0064, migration 0128), not by signing up. */
  madeByProvider: boolean("made_by_provider").notNull().default(false),
});

/**
 * `client` (migration 0123, ADR 0060) is someone the team reports to: read-only, always held to
 * some brands, and refused by withMember unless its caller lets clients in.
 */
export const MEMBERSHIP_ROLES = ["owner", "admin", "member", "client"] as const;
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
    /**
     * Whether they have every brand (migration 0122, ADR 0060). False: only those in
     * membershipBrands, and none when it lists none. Always true for owners and admins, and
     * never for a client.
     */
    allBrands: boolean("all_brands").notNull().default(true),
    /** Whether an owner or admin gets connection alert emails (migration 0030). Their own choice. */
    connectionAlerts: boolean("connection_alerts").notNull().default(true),
    /** When they last used the workspace, to the hour (migration 0060). Null: not yet. */
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }),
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
    /** The CallRail calls that count as its leads, `leads@callrail` (ADR 0049). */
    leadCallRule: text("lead_call_rule", { enum: LEAD_CALL_RULES }).notNull().default("none"),
    /** The CallRail form submissions that count as its leads, beside the calls (ADR 0049). */
    leadForms: text("lead_forms", { enum: LEAD_FORM_RULES }).notNull().default("none"),
    /** Competitor domains its SEO connections read beside its own (ADR 0022, settled answer 6). */
    seoCompetitors: text("seo_competitors").array().notNull().default([]),
    /** The seed of its theme, six-digit lowercase hex; null is Contour's own (ADR 0029). */
    accentColor: text("accent_color"),
    /** The color behind its logo in both modes, six-digit lowercase hex; null is white. */
    logoBackground: text("logo_background"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.id] })],
);

/** The brands of a member who doesn't have every one (migration 0122, ADR 0060). */
export const membershipBrands = pgTable(
  "membership_brands",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull(),
    brandId: uuid("brand_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId, t.brandId] }),
    foreignKey({
      columns: [t.workspaceId, t.userId],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    index("membership_brands_brand").on(t.workspaceId, t.brandId),
  ],
);

/** Postgres bytea, as a Node Buffer. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type LogoType = (typeof LOGO_TYPES)[number];

/** A brand's logo (migration 0057, ADR 0029): one per brand, deleted with it. */
export const brandLogos = pgTable(
  "brand_logos",
  {
    workspaceId: uuid("workspace_id").notNull(),
    brandId: uuid("brand_id").notNull(),
    contentType: text("content_type", { enum: LOGO_TYPES }).notNull(),
    bytes: bytea("bytes").notNull(),
    sha256: text("sha256").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.brandId] })],
);
