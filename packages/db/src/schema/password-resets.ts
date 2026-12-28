import { boolean, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./tenancy.ts";

// Mirrors migrations/0131_password_resets/up.sql (ADR 0065). Only backcast_system reaches it.

/** Links that set a new password, by hash, until they're used or half an hour has passed. */
export const passwordResets = pgTable(
  "password_resets",
  {
    /** SHA-256 of the link's token, hex. Never the token. */
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Mailed to the account's address, which using it then proves; false for the operator's. */
    mailed: boolean("mailed").notNull(),
    /** Emailed itself, so it counts toward what the address may be sent. */
    sent: boolean("sent").notNull().default(false),
    /** When a change on the account page ended it. It's kept until it would have run out. */
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** 30 minutes after it's made, in the migration's default. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("password_resets_user_id_idx").on(t.userId),
    index("password_resets_expiry").on(t.expiresAt),
  ],
);
