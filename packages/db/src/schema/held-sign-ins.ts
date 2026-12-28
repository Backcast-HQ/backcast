import { boolean, index, pgTable, smallint, text, timestamp } from "drizzle-orm/pg-core";

// Mirrors migrations/0130_held_sign_ins/up.sql (ADR 0065). Only backcast_system reaches it.

/** Google and Microsoft sign-ins waiting for a password, or for proof of the address. */
export const heldSignIns = pgTable(
  "held_sign_ins",
  {
    /** SHA-256 of the cookie's token, hex. Never the token. */
    tokenHash: text("token_hash").primaryKey(),
    providerId: text("provider_id", { enum: ["google", "microsoft"] }).notNull(),
    /** The provider's own id for the person. */
    accountId: text("account_id").notNull(),
    email: text("email").notNull(),
    /** The name the provider gave. */
    name: text("name"),
    /** The provider vouches for the address. Never changes. */
    providerVouched: boolean("provider_vouched").notNull(),
    /** Whose the address is has been shown, by that or by opening a mailed link. */
    proven: boolean("proven").notNull(),
    /** SHA-256 of the token in the last link mailed, hex. */
    linkHash: text("link_hash").unique("held_sign_ins_link_hash_key"),
    wrongPasswords: smallint("wrong_passwords").notNull().default(0),
    returnPath: text("return_path").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** 15 minutes after it's made, in the migration's default. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("held_sign_ins_email").on(t.email), index("held_sign_ins_expiry").on(t.expiresAt)],
);
