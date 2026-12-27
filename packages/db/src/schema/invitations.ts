import { sql } from "drizzle-orm";
import { foreignKey, index, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { memberships, users, workspaces } from "./tenancy.ts";

// Mirrors migrations/0020_invitations/up.sql and 0021_invitation_emails. The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

/** The roles an invitation can give. Owners are made by an owner, never by invitation. */
export const INVITATION_ROLES = ["admin", "member"] as const;
export type InvitationRole = (typeof INVITATION_ROLES)[number];

/** Invitations to a workspace. Only a hash of the link's token is stored; the link is shown once. */
export const invitations = pgTable(
  "invitations",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("invitations_id_key"),
    email: text("email").notNull(),
    role: text("role", { enum: INVITATION_ROLES }).notNull(),
    tokenHash: text("token_hash").notNull().unique("invitations_token_hash_key"),
    /** A member of this workspace; set null (only this column) when they leave, once revoked. */
    invitedBy: uuid("invited_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    expiresAt: instant("expires_at").notNull(),
    acceptedAt: instant("accepted_at"),
    acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
    revokedAt: instant("revoked_at"),
    /** When it was emailed, if it was (0021). The hourly email caps count these. */
    emailedAt: instant("emailed_at"),
    /** Who emailed it, with no foreign key, so it outlasts their membership (0021). */
    emailedBy: uuid("emailed_by"),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    index("invitations_emailed_at_idx")
      .on(t.emailedAt)
      .where(sql`${t.emailedAt} is not null`),
    // ON DELETE SET NULL (invited_by) in the migration, which Drizzle can't express.
    foreignKey({
      columns: [t.workspaceId, t.invitedBy],
      foreignColumns: [memberships.workspaceId, memberships.userId],
    }),
  ],
);
