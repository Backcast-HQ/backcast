import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { workspaces } from "./tenancy.ts";

// Mirrors migrations/0119_audit_events/up.sql (ADR 0061). The drift test fails if the two disagree.

export const AUDIT_ACTOR_KINDS = ["user", "staff", "api_key", "system"] as const;

/** Who changed what in a workspace a host keeps a log for. Written by recordAudit (audit.ts). */
export const auditEvents = pgTable(
  "audit_events",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    actorKind: text("actor_kind", { enum: AUDIT_ACTOR_KINDS }).notNull(),
    /** Kept once the account is deleted, when the name and address go. */
    actorUserId: uuid("actor_user_id"),
    actorName: text("actor_name"),
    actorEmail: text("actor_email"),
    staffEmail: text("staff_email"),
    apiKeyId: text("api_key_id"),
    apiKeyLabel: text("api_key_label"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    summary: text("summary").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [
    index("audit_events_workspace").on(t.workspaceId, t.at.desc(), t.id.desc()),
    index("audit_events_actor_user")
      .on(t.actorUserId)
      .where(sql`actor_user_id is not null`),
    index("audit_events_target_member")
      .on(t.targetId)
      .where(sql`target_type = 'member'`),
    index("audit_events_target_invitation")
      .on(sql`lower(target_label)`)
      .where(sql`target_type = 'invitation'`),
    index("audit_events_target_session")
      .on(t.targetId)
      .where(sql`target_type = 'operate_as_session'`),
  ],
);
