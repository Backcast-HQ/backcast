import { primaryKey, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./tenancy.ts";

// Mirrors migrations/0070_shopify_customer_key/up.sql. The drift test fails if the two disagree.

/**
 * Pseudonyms erased at a person's request (ADR 0034): kept, as the keyed hash they already are, so
 * a row that reads the person again lands as nobody.
 */
export const pseudonymErasures = pgTable(
  "pseudonym_erasures",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    pseudonym: text("pseudonym").notNull(),
    erasedAt: timestamp("erased_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.pseudonym] })],
);
