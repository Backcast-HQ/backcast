import { index, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { workspaces } from "./tenancy.ts";

// Mirrors migrations/0023_shopify_redactions/up.sql. The drift test fails if the two disagree.

const instant = (name: string) => timestamp(name, { withTimezone: true });

export const SHOP_REDACTION_OUTCOMES = ["erased", "review"] as const;
export type ShopRedactionOutcome = (typeof SHOP_REDACTION_OUTCOMES)[number];

/** Shopify shop/redact requests, kept until they're carried out. */
export const shopifyRedactions = pgTable(
  "shopify_redactions",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    id: uuid("id").notNull().unique("shopify_redactions_id_key"),
    clientId: text("client_id").notNull(),
    shop: text("shop").notNull(),
    uninstalledBy: instant("uninstalled_by").notNull(),
    receivedAt: instant("received_at").notNull().defaultNow(),
    doneAt: instant("done_at"),
    outcome: text("outcome", { enum: SHOP_REDACTION_OUTCOMES }),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    unique("shopify_redactions_workspace_id_client_id_shop_uninstalled_by_key").on(
      t.workspaceId,
      t.clientId,
      t.shop,
      t.uninstalledBy,
    ),
    index("shopify_redactions_pending_idx")
      .on(t.receivedAt)
      .where(sql`done_at is null`),
  ],
);
