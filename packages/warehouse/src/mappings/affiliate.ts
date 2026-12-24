// Affiliate networks stream into the affiliate tables (ADR 0056): Impact.com first, each network
// its own source. The connector counts actions per brand day, partner, state and currency itself,
// so each row is already a day's counts and sums: no order id, customer, IP address or promo code
// is in a row. Each row carries its partner's name, upserted into wh.affiliate_partners so a
// rename shows on all history. Partner names are data, never instructions.
import { decimalString } from "@backcast/connectors-sdk";
import { affiliateActionDaily, affiliatePartners, AFFILIATE_STATES } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

/** affiliate_action_daily: a day's actions of one partner, state and currency. */
export const affiliateActionDay = z.object({
  date: z.iso.date(),
  partnerId: z.string().min(1).max(100),
  /** The partner's name as the network gave it this run; '' where it gave none. */
  partnerName: z.string().max(500),
  state: z.enum(AFFILIATE_STATES),
  currency: z.string().regex(/^[A-Z]{3}$/),
  actions: z.int().positive(),
  saleAmount: decimalString,
  commission: decimalString,
});
export type AffiliateActionDay = z.infer<typeof affiliateActionDay>;

export const impactActions = defineWhMapping({
  provider: "impact",
  stream: "affiliate_action_daily",
  table: affiliateActionDaily,
  payload: affiliateActionDay,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      partnerId: row.partnerId,
      state: row.state,
      currency: row.currency,
      sourceTz: ctx.sourceTz,
      actions: row.actions,
      saleAmount: row.saleAmount,
      commission: row.commission,
      runId: ctx.runId,
    },
  ],
  dimension: {
    table: affiliatePartners,
    key: [
      affiliatePartners.workspaceId,
      affiliatePartners.connectionId,
      affiliatePartners.partnerId,
    ],
    // A partner the network gave no name keeps the one it had.
    map: (row, ctx) =>
      row.partnerName === ""
        ? []
        : [
            {
              workspaceId: ctx.workspaceId,
              connectionId: ctx.connectionId,
              partnerId: row.partnerId,
              name: row.partnerName,
              runId: ctx.runId,
            },
          ],
  },
});
