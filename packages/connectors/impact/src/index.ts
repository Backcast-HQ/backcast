// The Impact.com connector (ADR 0056): an account's affiliate actions, counted per brand day by
// partner, state and currency, with the sale amounts and commissions summed. Impact is its own
// source: its sales are never added to Shopify's revenue, nor its commission to ad spend. Counts
// and sums, never a record per action: no order id, customer, IP address or promo code is kept.

import {
  defineConnector,
  defineStream,
  type AccountContext,
  type AccountInfo,
  type ConnectorContext,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  accountSidSchema,
  accountUrl,
  credentialsSchema,
  listAll,
  listPrograms,
  type CallContext,
  type Credentials,
  type Program,
} from "./client.ts";
import { ActionCounter, actionDayRow, rangeParams, ranges, type ActionDayRow } from "./rows.ts";

export {
  API_BASE,
  authorization,
  impactError,
  listPrograms,
  type Credentials,
  type Program,
} from "./client.ts";
export { amountOf, eventInstant, RANGE_DAYS, rangeParams, ranges } from "./rows.ts";
export type { ActionDayRow };

export const configSchema = z.object({
  /** The Impact account the connection reports on, by its SID: the login's own. */
  accountSid: accountSidSchema,
});
export type Config = z.infer<typeof configSchema>;
type Ctx = ConnectorContext<Config, Credentials>;

/**
 * Days re-read every run (ADR 0056, answer 2): the longer of two months and the account's longest
 * locking period plus 30 days, or 90 days where no locking period can be read. Impact's Brand API
 * documents no locking period on a program (it's set on contract terms the API doesn't return),
 * so every account gets 90, which also covers a locking period up to 60 days.
 */
export const RESTATEMENT_DAYS = 90;
/** Impact reaches back three years; a little less, so no range's offset reaches past it. */
export const BACKFILL_DAYS = 1090;

/** Every action of every program whose event falls on the window's brand days, counted. */
export async function readActions(ctx: Ctx, window: DateWindow): Promise<ActionDayRow[]> {
  const call: CallContext = ctx;
  const programs = await listPrograms(call);
  const counter = new ActionCounter(window, ctx.accountTimeZone);
  for (const program of programs) {
    for (const range of ranges(window)) {
      for await (const raw of listAll(
        call,
        accountUrl(ctx.credentials, "/Actions", {
          CampaignId: program.id,
          ...rangeParams(range, ctx.accountTimeZone),
        }),
        "Actions",
        "actions",
      )) {
        counter.add(raw);
      }
    }
  }
  return counter.rows();
}

/** The account, named by its programs: Impact's API gives the account itself no name. */
export function accountInfo(accountSid: string, programs: readonly Program[]): AccountInfo {
  const [first] = programs;
  const more = programs.length - 1;
  const name = !first
    ? `Impact account ${accountSid}`
    : more === 0
      ? first.name
      : `${first.name} and ${more} more program${more === 1 ? "" : "s"}`;
  return {
    id: accountSid,
    name: name.slice(0, 200),
    // The connection takes the brand's reporting zone: every day is the brand's (ADR 0028).
    timeZone: null,
    // Each action carries its own currency.
    currency: null,
  };
}

export const connector = defineConnector<Config, Credentials>({
  id: "impact",
  name: "Impact.com",
  sdkVersion: 1,
  api: {
    version: "v14",
    sunsetsOn: null,
    docsUrl: "https://integrations.impact.com/impact-brand/reference",
  },
  configSchema,
  credentialsSchema,
  // 1,000 requests an hour per account (ADR 0056).
  rateLimit: { concurrency: 1, requestsPerMinute: 16, sharedBy: "account" },

  async check(ctx) {
    if (ctx.config.accountSid !== ctx.credentials.accountSid.trim()) {
      return {
        ok: false,
        reason: "these Impact credentials are for another account than the connection's",
      };
    }
    await listPrograms(ctx);
    return { ok: true };
  },

  describeAccount: async (ctx) =>
    accountInfo(ctx.credentials.accountSid.trim(), await listPrograms(ctx)),

  // A SID and token reach one account.
  listAccounts: async (ctx: AccountContext<Credentials>) => [
    accountInfo(ctx.credentials.accountSid.trim(), await listPrograms(ctx)),
  ],

  streams: [
    defineStream<Config, Credentials, ActionDayRow>({
      name: "affiliate_action_daily",
      grain: "day",
      timeZone: "account",
      readsConfig: ["accountSid"],
      // Brands approve and reverse actions after the fact: re-reading by event date moves each
      // one to its new state on its original day (ADR 0056, item 4 and answer 2).
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      rowSchema: actionDayRow,
      measures: ["actions", "saleAmount", "commission"],
      key: ["partnerId", "state", "currency"],
      read: async (ctx, { window }) => ({ rows: await readActions(ctx, window), cursor: null }),
    }),
  ],
});
