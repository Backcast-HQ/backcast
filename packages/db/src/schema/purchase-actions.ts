import { foreignKey, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { connections } from "./connections.ts";
import { brands } from "./tenancy.ts";

// Mirrors migrations/0029_purchase_actions/up.sql. The drift test fails if the two disagree.

/**
 * The conversion actions a brand counts as its purchases (ADR 0016), each by the connection that
 * lands it. None means the brand hasn't chosen.
 */
export const brandPurchaseActions = pgTable(
  "brand_purchase_actions",
  {
    workspaceId: uuid("workspace_id").notNull(),
    brandId: uuid("brand_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    /** wh.ad_conversion_actions.action_id: Google's resource name, Meta's action type. */
    actionId: text("action_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.brandId, t.connectionId, t.actionId] }),
    foreignKey({
      columns: [t.workspaceId, t.brandId],
      foreignColumns: [brands.workspaceId, brands.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.workspaceId, t.brandId, t.connectionId],
      foreignColumns: [connections.workspaceId, connections.brandId, connections.id],
    }).onDelete("cascade"),
  ],
);
