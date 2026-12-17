import {
  boolean,
  char,
  date,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { connections } from "./connections.ts";
import { brands, memberships, workspaces } from "./tenancy.ts";

// Mirrors migrations/0014_goals/up.sql (ADR 0011) and 0084_source_migration's target_changes. The
// drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });
const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" });

export const GOAL_STATUSES = ["active", "archived"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];
export const EFFORT_CHANNELS = [
  "paid_search",
  "paid_social",
  "email",
  "sms",
  "push",
  "organic_search",
  "web",
  "other",
] as const;
export type EffortChannel = (typeof EFFORT_CHANNELS)[number];
export const EFFORT_ORIGINS = ["discovered", "manual"] as const;
export type EffortOrigin = (typeof EFFORT_ORIGINS)[number];
export const EFFORT_OBJECT_TYPES = ["ad_campaign", "email_campaign", "email_flow"] as const;
export type EffortObjectType = (typeof EFFORT_OBJECT_TYPES)[number];
export const TARGET_RULES = ["reach", "stay_above", "stay_below"] as const;
export type TargetRule = (typeof TARGET_RULES)[number];
export const TARGET_PERIODS = ["month", "quarter", "whole"] as const;
export type TargetPeriod = (typeof TARGET_PERIODS)[number];
/** Internal targets are the team's own; shared ones reach anyone the team reports to (ADR 0012). */
export const TARGET_VISIBILITIES = ["internal", "shared"] as const;
export type TargetVisibility = (typeof TARGET_VISIBILITIES)[number];
export const TARGET_READS = ["brand", "efforts"] as const;
export type TargetReads = (typeof TARGET_READS)[number];

export const engagements = pgTable(
  "engagements",
  {
    workspaceId: workspaceId(),
    id: uuid("id").notNull(),
    brandId: uuid("brand_id").notNull(),
    name: text("name").notNull(),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    status: text("status", { enum: GOAL_STATUSES }).notNull().default("active"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique().on(t.workspaceId, t.brandId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
  ],
);

export const efforts = pgTable(
  "efforts",
  {
    workspaceId: workspaceId(),
    id: uuid("id").notNull(),
    brandId: uuid("brand_id").notNull(),
    /** Null: not assigned to an engagement yet. */
    engagementId: uuid("engagement_id"),
    name: text("name").notNull(),
    /** True once a person renames it; discovery then stops following the platform's name. */
    nameEdited: boolean("name_edited").notNull().default(false),
    /** True once a person merges campaigns into it: removing a connection then never deletes it. */
    merged: boolean("merged").notNull().default(false),
    channel: text("channel", { enum: EFFORT_CHANNELS }).notNull(),
    origin: text("origin", { enum: EFFORT_ORIGINS }).notNull(),
    status: text("status", { enum: GOAL_STATUSES }).notNull().default("active"),
    goalType: text("goal_type"),
    ownerId: uuid("owner_id"),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    /** True once a person sets the dates; discovery then stops moving them. */
    datesEdited: boolean("dates_edited").notNull().default(false),
    budget: numeric("budget", { precision: 18, scale: 2 }),
    budgetCurrency: char("budget_currency", { length: 3 }),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique().on(t.workspaceId, t.brandId, t.id),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (engagement_id) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.brandId, t.engagementId],
      foreignColumns: [engagements.workspaceId, engagements.brandId, engagements.id],
    }),
    // ON DELETE SET NULL (owner_id) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.ownerId],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);

export const effortLinks = pgTable(
  "effort_links",
  {
    workspaceId: workspaceId(),
    brandId: uuid("brand_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    objectType: text("object_type", { enum: EFFORT_OBJECT_TYPES }).notNull(),
    externalId: text("external_id").notNull(),
    effortId: uuid("effort_id").notNull(),
    /** The object's first and last day of data, kept by discovery; an effort's dates come from these. */
    firstDay: date("first_day"),
    lastDay: date("last_day"),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.connectionId, t.objectType, t.externalId] }),
    foreignKey({
      columns: [t.workspaceId, t.brandId, t.effortId],
      foreignColumns: [efforts.workspaceId, efforts.brandId, efforts.id],
    }).onDelete("restrict"),
    foreignKey({
      columns: [t.workspaceId, t.brandId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.brandId, connections.id],
    }).onDelete("cascade"),
    index("effort_links_effort").on(t.workspaceId, t.effortId),
  ],
);

export const targets = pgTable(
  "targets",
  {
    workspaceId: workspaceId(),
    id: uuid("id").notNull(),
    brandId: uuid("brand_id").notNull(),
    /** Exactly one of engagementId and effortId. */
    engagementId: uuid("engagement_id"),
    effortId: uuid("effort_id"),
    metricKey: text("metric_key").notNull(),
    rule: text("rule", { enum: TARGET_RULES }).notNull(),
    period: text("period", { enum: TARGET_PERIODS }).notNull(),
    revenueScope: text("revenue_scope", { enum: ["whole_store", "attributed"] }),
    revenueBasis: text("revenue_basis", { enum: ["net", "gross"] }),
    visibility: text("visibility", { enum: TARGET_VISIBILITIES }).notNull().default("internal"),
    isPrimary: boolean("is_primary").notNull().default(false),
    /** For an engagement's target: the whole brand, or only the engagement's efforts. */
    reads: text("reads", { enum: TARGET_READS }),
    /** When and by whom visibility last changed: an explicit, recorded change (ADR 0011). */
    visibilityChangedAt: instant("visibility_changed_at"),
    visibilityChangedBy: uuid("visibility_changed_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.brandId, t.engagementId],
      foreignColumns: [engagements.workspaceId, engagements.brandId, engagements.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.brandId, t.effortId],
      foreignColumns: [efforts.workspaceId, efforts.brandId, efforts.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (visibility_changed_by) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.visibilityChangedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    // The partial unique indexes (one target per metric and period, one primary) are in the
    // migration; Drizzle can't express NULLS NOT DISTINCT on a partial index.
  ],
);

export const targetVersions = pgTable(
  "target_versions",
  {
    workspaceId: workspaceId(),
    targetId: uuid("target_id").notNull(),
    validFrom: date("valid_from").notNull(),
    /** Exclusive; null means still in force. */
    validTo: date("valid_to"),
    value: numeric("value", { precision: 24, scale: 6 }).notNull(),
    baseline: numeric("baseline", { precision: 24, scale: 6 }),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.targetId, t.validFrom] }),
    foreignKey({
      columns: [t.workspaceId, t.targetId],
      foreignColumns: [targets.workspaceId, targets.id],
    }).onDelete("cascade"),
  ],
);

/**
 * A target's change log (ADR 0042, migration 0084): what it reads, changed by a member or by
 * Backcast itself (`byBackcast`, with no member). `detail` holds a TargetChangeDetail from
 * @backcast/core.
 */
export const targetChanges = pgTable(
  "target_changes",
  {
    workspaceId: workspaceId(),
    id: uuid("id").notNull().unique("target_changes_id_key"),
    targetId: uuid("target_id").notNull(),
    action: text("action", { enum: ["source", "blend", "waiting", "effort"] }).notNull(),
    detail: jsonb("detail").$type<unknown>().notNull(),
    changedBy: uuid("changed_by"),
    byBackcast: boolean("by_backcast").notNull().default(false),
    changedAt: instant("changed_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    foreignKey({
      columns: [t.workspaceId, t.targetId],
      foreignColumns: [targets.workspaceId, targets.id],
    }).onDelete("cascade"),
    // ON DELETE SET NULL (changed_by) in the migration.
    foreignKey({
      columns: [t.workspaceId, t.changedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
    index("target_changes_target").on(t.workspaceId, t.targetId, t.changedAt.desc()),
  ],
);
