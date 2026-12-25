// Attentive through its SFTP data feeds (ADR 0055): its API returns no campaign results, so the
// two CSV files it writes each night, General Events and Conversions, are read from the brand's
// SFTP account and counted per brand day, message and channel. A ONE_TIME message is a campaign,
// an AUTOMATED one a journey's message. Days are the brand's: each event's UTC instant is counted on
// its day in the connection's zone, which is the brand's. No subscriber data is kept: the feeds'
// phone, email and client id columns are skipped as each row is parsed.
import {
  AccessDeniedError,
  addDays,
  decimalString,
  defineConnector,
  defineStream,
  type AccountContext,
  type AccountInfo,
  type ConnectorContext,
  type DateString,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import { csvRecords, feedFile, FeedTally, type MessageDay, type MessageType } from "./feed.ts";
import {
  accountOf,
  credentialsSchema,
  openSftp,
  type Credentials,
  type FeedEntry,
  type FeedSession,
  type OpenFeed,
} from "./sftp.ts";

export { csvRecords, feedFile, feedInstant, FeedTally } from "./feed.ts";
export {
  accountOf,
  credentialsSchema,
  FEED_FOLDERS,
  fingerprint,
  hostAndPort,
  openSftp,
  type Credentials,
  type FeedEntry,
  type FeedSession,
  type OpenFeed,
} from "./sftp.ts";

const config = z.object({
  /** The SFTP login the connection reads, `username@host`. */
  account: z.string().min(3).max(500),
  /**
   * The currency of the brand's Attentive account, which the feed's order values are in: the
   * brand's reporting currency, taken when connecting, as the feed names none.
   */
  currency: z.string().regex(/^[A-Z]{3}$/),
});
type Config = z.infer<typeof config>;
type Ctx = ConnectorContext<Config, Credentials>;

/**
 * What every row's conversions count: the orders Attentive's Conversions feed attributes to a
 * message, and their value. The feed names no conversion metric, so the warehouse keeps this id.
 */
export const CONVERSION_METRIC_ID = "attentive_attributed_order";

const count = z.int().nonnegative();
export const messageRow = z.object({
  date: z.iso.date(),
  messageId: z.string().min(1).max(100),
  messageName: z.string(),
  sendChannel: z.enum(["sms", "email"]),
  recipients: count,
  delivered: count,
  bounced: count,
  opens: count,
  clicks: count,
  unsubscribes: count,
  conversionMetricId: z.literal(CONVERSION_METRIC_ID),
  conversions: count,
  conversionValue: decimalString.refine((v) => !v.startsWith("-"), "is negative"),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export type MessageRow = z.infer<typeof messageRow>;
const MEASURES = [
  "recipients",
  "delivered",
  "bounced",
  "opens",
  "clicks",
  "unsubscribes",
  "conversions",
  "conversionValue",
] as const;

/** The feeds' files in the folder, each with the feed and day its name gives. */
function feedFiles(entries: readonly FeedEntry[]) {
  return entries.flatMap((e) => {
    const file = feedFile(e.name);
    return file ? [{ ...e, ...file }] : [];
  });
}

/**
 * The account's name: its Attentive domain, from the feeds' file names, once there are any; its
 * login until then.
 */
function accountInfo(credentials: Credentials, entries: readonly FeedEntry[]): AccountInfo {
  const named = feedFiles(entries)
    .map((f) => /^(.+)_attentive_/i.exec(f.name)?.[1])
    .find((d) => d !== undefined && d !== "");
  return {
    id: accountOf(credentials),
    name: named ? `Attentive (${named})` : `Attentive (${credentials.username})`,
    // The connection takes the brand's zone and currency: the feed has neither.
    timeZone: null,
    currency: null,
  };
}

async function withSession<T>(
  open: OpenFeed,
  ctx: Pick<AccountContext<Credentials>, "credentials" | "signal">,
  fn: (s: FeedSession) => Promise<T>,
): Promise<T> {
  const session = await open(ctx.credentials, ctx.signal);
  try {
    return await fn(session);
  } finally {
    session.close();
  }
}

/** Checks the credentials are the configured login's, so a pasted login reads only its account. */
function assertAccount(ctx: Ctx): void {
  if (accountOf(ctx.credentials) !== ctx.config.account) {
    throw new AccessDeniedError("these SFTP credentials are for another Attentive account");
  }
}

/**
 * One message type's rows for the window. A brand day can reach into the UTC days either side of
 * it, so the files dated a day before the window to two days after it are read (the files'
 * dates may be the day their events happened or the night they were written). Only days inside the
 * window are kept, and none from before the feed's first file still on the server.
 */
export async function readMessages(
  open: OpenFeed,
  ctx: Ctx,
  window: DateWindow,
  type: MessageType,
): Promise<MessageRow[]> {
  assertAccount(ctx);
  return withSession(open, ctx, async (session) => {
    const files = feedFiles(await session.list());
    const events = files.filter((f) => f.kind === "events").map((f) => f.date);
    const first: DateString | null = events.sort()[0] ?? null;
    const from = addDays(window.from, -1);
    const to = addDays(window.to, 2);
    const tally = new FeedTally(ctx.accountTimeZone);
    for (const f of files.sort((a, b) => a.name.localeCompare(b.name))) {
      if (f.date < from || f.date > to) continue;
      ctx.signal.throwIfAborted();
      await tally.add(f.kind, f.name, csvRecords(session.read(f.path)));
    }
    ctx.log("read Attentive feed files", {
      files: files.filter((f) => f.date >= from && f.date <= to).length,
    });
    return tally.rows(window, type, first).map((r: MessageDay) => ({
      date: r.date,
      messageId: r.messageId,
      messageName: r.messageName,
      sendChannel: r.sendChannel,
      recipients: r.recipients,
      delivered: r.delivered,
      bounced: r.bounced,
      opens: r.opens,
      clicks: r.clicks,
      unsubscribes: r.unsubscribes,
      conversionMetricId: CONVERSION_METRIC_ID,
      conversions: r.conversions,
      conversionValue: r.conversionValue,
      currency: ctx.config.currency,
    }));
  });
}

/** Days re-read every run. Files never change once written, and arrive by 10:00 UTC the next day. */
export const RESTATEMENT_DAYS = 4;
/** Attentive deletes each file 30 days after writing it. */
export const BACKFILL_DAYS = 30;

/** The connector, reading its files through `open`: SFTP, or a stand-in in tests. */
export function attentiveConnector(open: OpenFeed) {
  const stream = (name: string, type: MessageType) =>
    defineStream<Config, Credentials, MessageRow>({
      name,
      grain: "day",
      timeZone: "account",
      restatementWindowDays: RESTATEMENT_DAYS,
      backfillDays: BACKFILL_DAYS,
      // The feeds come once a night: four reads a day find each new file within hours of it.
      everyHours: 6,
      rowSchema: messageRow,
      measures: MEASURES,
      key: ["messageId", "sendChannel"],
      read: async (ctx, { window }) => ({
        rows: await readMessages(open, ctx, window, type),
        cursor: null,
      }),
    });

  return defineConnector<Config, Credentials>({
    id: "attentive",
    name: "Attentive",
    sdkVersion: 1,
    api: {
      // The feeds aren't versioned: this names the documented file layout read.
      version: "sftp-data-feeds",
      sunsetsOn: null,
      docsUrl:
        "https://docs.attentive.com/pages/developer-guides/sftp-solution/attentive-sftp-data-feeds/",
    },
    configSchema: config,
    credentialsSchema,
    // One SFTP session at a time per connection.
    rateLimit: { concurrency: 1 },

    async check(ctx) {
      assertAccount(ctx);
      await withSession(open, ctx, (s) => s.list());
      return { ok: true };
    },

    describeAccount: (ctx) =>
      withSession(open, ctx, async (s) => accountInfo(ctx.credentials, await s.list())),

    // An SFTP login is one brand's account.
    listAccounts: (ctx) =>
      withSession(open, ctx, async (s) => [accountInfo(ctx.credentials, await s.list())]),

    streams: [stream("campaign_daily", "ONE_TIME"), stream("journey_daily", "AUTOMATED")],
  });
}

export const connector = attentiveConnector(openSftp);
