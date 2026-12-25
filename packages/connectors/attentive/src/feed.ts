// Attentive's two nightly CSV feeds, General Events and Conversions, read as a stream and counted
// per brand day, message and channel (ADR 0055). Only the columns the counts need are ever read
// from a row: the subscriber's phone, email, client id and every other column are skipped as each
// row is parsed, so they never leave this file, raw included.
import {
  addDays,
  addDecimals,
  decimalString,
  PermanentError,
  type DateString,
  type DateWindow,
} from "@backcast/connectors-sdk";

export type FeedKind = "events" | "conversions";

/**
 * The feed and date a file holds, from Attentive's `{attn_domain}_attentive_{file_type}_{date}.csv`:
 * `email_SMS` is General Events, `conversions` Conversions. Null for any other file.
 */
export function feedFile(name: string): { kind: FeedKind; date: DateString } | null {
  const match = /_attentive_(email_sms|conversions)_(\d{4})(\d{2})(\d{2})\.csv$/i.exec(name);
  if (!match) return null;
  const [, type = "", y, m, d] = match;
  const date = `${y}-${m}-${d}`;
  if (Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return null;
  return { kind: type.toLowerCase() === "conversions" ? "conversions" : "events", date };
}

/**
 * The records of a CSV text stream, as arrays of fields: commas between fields, double quotes
 * around fields holding commas, quotes or line breaks (a doubled quote inside is one quote), and
 * CRLF or LF between records. A leading byte order mark is dropped; blank lines are skipped.
 */
export async function* csvRecords(chunks: AsyncIterable<string>): AsyncGenerator<string[]> {
  let field = "";
  let record: string[] = [];
  let quoted = false;
  let afterQuote = false;
  let first = true;
  let pendingCr = false;
  const end = function* () {
    record.push(field);
    field = "";
    if (record.length > 1 || record[0] !== "") yield record;
    record = [];
  };
  for await (let chunk of chunks) {
    if (first && chunk.length > 0) {
      if (chunk.charCodeAt(0) === 0xfeff) chunk = chunk.slice(1);
      first = false;
    }
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (pendingCr) {
        pendingCr = false;
        if (c === "\n") continue;
      }
      if (quoted) {
        if (c === '"') {
          if (chunk[i + 1] === '"') {
            field += '"';
            i++;
          } else if (i + 1 === chunk.length) {
            // A quote at a chunk's end: the next chunk says whether it's doubled.
            quoted = false;
            afterQuote = true;
          } else {
            quoted = false;
          }
        } else field += c;
        continue;
      }
      if (afterQuote) {
        afterQuote = false;
        if (c === '"') {
          field += '"';
          quoted = true;
          continue;
        }
      }
      if (c === '"' && field === "") quoted = true;
      else if (c === ",") {
        record.push(field);
        field = "";
      } else if (c === "\n" || c === "\r") {
        pendingCr = c === "\r";
        yield* end();
      } else field += c;
    }
  }
  if (quoted) throw new PermanentError("an Attentive feed file ends inside a quoted field");
  if (field !== "" || record.length > 0) yield* end();
}

/**
 * An event's or order's instant, in milliseconds. Attentive writes UTC, as
 * `2020-04-10T21:55:00+00:00` (General Events) or `2021-03-30T00:09:07` (Conversions); a time with
 * no offset, written with a space, or as its sample file's `7/27/22 0:06`, is UTC too.
 */
export function feedInstant(text: string): number | null {
  const t = text.trim();
  const iso =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/.exec(t);
  if (iso) {
    const offset = iso[3] ?? "Z";
    const ms = Date.parse(
      `${iso[1]}T${iso[2]}${offset.length === 5 ? `${offset.slice(0, 3)}:${offset.slice(3)}` : offset}`,
    );
    return Number.isNaN(ms) ? null : ms;
  }
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (us) {
    const [, mo, d, y = "", h, mi, s] = us;
    const year = y.length === 2 ? 2000 + Number(y) : Number(y);
    const ms = Date.UTC(year, Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
    const back = new Date(ms);
    return back.getUTCDate() === Number(d) && back.getUTCMonth() === Number(mo) - 1 ? ms : null;
  }
  return null;
}

export type Channel = "sms" | "email";
/** ONE_TIME messages are campaigns, AUTOMATED ones journeys' messages; no other type is read. */
export type MessageType = "ONE_TIME" | "AUTOMATED";

/** A message's channel as a row names it: `message_channel`, else `subscription_channel`. */
function namedChannel(value: string | undefined): Channel | null {
  const v = (value ?? "").trim().toUpperCase();
  if (v === "TEXT" || v === "SMS") return "sms";
  if (v === "EMAIL") return "email";
  return null;
}

const MEASURES = ["recipients", "delivered", "bounced", "opens", "clicks", "unsubscribes"] as const;
type Measure = (typeof MEASURES)[number];

/** What an event type counts towards, and on which channel when the type itself says. */
const EVENT_COUNTS: Readonly<Record<string, { measure: Measure; channel?: Channel }>> = {
  // A text sent to a subscriber. Email sends are EMAIL_PROCESSED.
  MESSAGE_RECEIPT: { measure: "recipients", channel: "sms" },
  EMAIL_PROCESSED: { measure: "recipients", channel: "email" },
  EMAIL_DELIVERED: { measure: "delivered", channel: "email" },
  EMAIL_BOUNCE: { measure: "bounced", channel: "email" },
  EMAIL_HARD_BOUNCE: { measure: "bounced", channel: "email" },
  EMAIL_SOFT_BOUNCE: { measure: "bounced", channel: "email" },
  EMAIL_MESSAGE_OPENED: { measure: "opens", channel: "email" },
  MESSAGE_LINK_CLICK: { measure: "clicks" },
  SUBSCRIPTION_OPTED_OUT: { measure: "unsubscribes" },
  OPT_OUT: { measure: "unsubscribes" },
};

/** One message's counts on one brand day and channel. */
export interface MessageDay {
  date: DateString;
  messageType: MessageType;
  messageId: string;
  messageName: string;
  sendChannel: Channel;
  recipients: number;
  delivered: number;
  bounced: number;
  opens: number;
  clicks: number;
  unsubscribes: number;
  conversions: number;
  conversionValue: string;
}

type Tally = Omit<MessageDay, "date" | "messageType" | "messageId" | "messageName" | "sendChannel">;
const emptyTally = (): Tally => ({
  recipients: 0,
  delivered: 0,
  bounced: 0,
  opens: 0,
  clicks: 0,
  unsubscribes: 0,
  conversions: 0,
  conversionValue: "0",
});

const QUARTER_HOUR = 15 * 60_000;
const MAX_ID = 100;

/**
 * Counts the feeds' rows per brand day, message and channel. Every zone's offset is a whole number
 * of quarter hours, so an instant's day is looked up once per quarter hour.
 */
export class FeedTally {
  private readonly days = new Map<number, DateString>();
  private readonly format: Intl.DateTimeFormat;
  /** day, type, id, channel (or "?" until a later row names it) -> counts. */
  private readonly tallies = new Map<string, Tally>();
  private readonly names = new Map<string, string>();
  private readonly types = new Map<string, MessageType>();
  /** A message's channel, as its sends or email events name it. */
  private readonly channels = new Map<string, Channel>();

  constructor(timeZone: string) {
    this.format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }

  private dayOf(ms: number): DateString {
    const bucket = Math.floor(ms / QUARTER_HOUR);
    let day = this.days.get(bucket);
    if (day === undefined) {
      day = this.format.format(new Date(bucket * QUARTER_HOUR)) as DateString;
      this.days.set(bucket, day);
    }
    return day;
  }

  /** Reads one file's records, its first record the header. Skips rows no count reads. */
  async add(kind: FeedKind, file: string, records: AsyncIterable<string[]>): Promise<void> {
    let header: Map<string, number> | undefined;
    let line = 0;
    for await (const record of records) {
      line++;
      if (!header) {
        header = new Map(record.map((h, i) => [h.trim().toLowerCase(), i]));
        if (!header.has("timestamp") || !header.has("message_id")) {
          throw new PermanentError(
            `the Attentive file ${file} has no timestamp or message_id column`,
          );
        }
        if (kind === "events" && !header.has("type")) {
          throw new PermanentError(`the Attentive file ${file} has no type column`);
        }
        if (kind === "conversions" && !header.has("amount") && !header.has("total")) {
          throw new PermanentError(`the Attentive file ${file} has no amount or total column`);
        }
        continue;
      }
      // Only these columns are read: nothing about the subscriber.
      const h = header;
      const col = (name: string) => {
        const i = h.get(name);
        return i === undefined ? undefined : record[i];
      };
      if (kind === "events") this.event(col, file, line);
      else this.conversion(col, file, line);
    }
  }

  private message(col: (name: string) => string | undefined, file: string, line: number) {
    const id = (col("message_id") ?? "").trim();
    const type = (col("message_type") ?? "").trim().toUpperCase();
    if (id === "" || (type !== "ONE_TIME" && type !== "AUTOMATED")) return null;
    if (id.length > MAX_ID) {
      throw new PermanentError(
        `the Attentive file ${file} has a message_id too long on row ${line}`,
      );
    }
    const ms = feedInstant(col("timestamp") ?? "");
    if (ms === null) {
      throw new PermanentError(
        `the Attentive file ${file} has a timestamp it can't read on row ${line}`,
      );
    }
    const name = (col("message_name") ?? "").trim();
    if (name !== "") this.names.set(id, name);
    this.types.set(id, type);
    return {
      id,
      type: type as MessageType,
      day: this.dayOf(ms),
      named: namedChannel(col("message_channel")) ?? namedChannel(col("subscription_channel")),
    };
  }

  private tally(day: DateString, type: MessageType, id: string, channel: Channel | "?"): Tally {
    const key = JSON.stringify([day, type, id, channel]);
    let t = this.tallies.get(key);
    if (!t) {
      t = emptyTally();
      this.tallies.set(key, t);
    }
    return t;
  }

  private event(col: (name: string) => string | undefined, file: string, line: number) {
    const counts = EVENT_COUNTS[(col("type") ?? "").trim().toUpperCase()];
    if (!counts) return;
    const m = this.message(col, file, line);
    if (!m) return;
    // A send names the message's channel. A text's receipt that says it was an email is skipped:
    // an email's sends are counted from EMAIL_PROCESSED.
    if (counts.channel && m.named && m.named !== counts.channel) return;
    const channel = counts.channel ?? m.named;
    if (counts.channel) this.channels.set(m.id, counts.channel);
    this.tally(m.day, m.type, m.id, channel ?? "?")[counts.measure] += 1;
  }

  private conversion(col: (name: string) => string | undefined, file: string, line: number) {
    const m = this.message(col, file, line);
    if (!m) return;
    const raw = (col("amount") ?? col("total") ?? "").trim();
    const value = raw === "" ? "0" : raw;
    if (!decimalString.safeParse(value).success || value.startsWith("-")) {
      throw new PermanentError(
        `the Attentive file ${file} has an order value it can't read on row ${line}`,
      );
    }
    const t = this.tally(m.day, m.type, m.id, m.named ?? "?");
    t.conversions += 1;
    t.conversionValue = addDecimals(t.conversionValue, value);
  }

  /**
   * The counts for each day of the window, for one message type. A row whose channel no column
   * names takes its message's, from the message's sends or email events; else it's a text, as
   * Attentive's messages mostly are. A day is left out when it may reach back before `firstFile`,
   * the feed's first day still on the server, so no day is reported from part of its events.
   */
  rows(window: DateWindow, type: MessageType, firstFile: DateString | null): MessageDay[] {
    const merged = new Map<string, MessageDay>();
    const earliest = firstFile === null ? window.from : addDays(firstFile, 1);
    for (const [key, t] of this.tallies) {
      const [day, msgType, id, named] = JSON.parse(key) as [
        DateString,
        MessageType,
        string,
        string,
      ];
      if (msgType !== type || day < window.from || day > window.to || day < earliest) continue;
      const channel: Channel =
        named === "sms" || named === "email" ? named : (this.channels.get(id) ?? "sms");
      const k = JSON.stringify([day, id, channel]);
      const row = merged.get(k) ?? {
        date: day,
        messageType: type,
        messageId: id,
        messageName: this.names.get(id) ?? "",
        sendChannel: channel,
        ...emptyTally(),
      };
      for (const measure of MEASURES) row[measure] += t[measure];
      row.conversions += t.conversions;
      row.conversionValue = addDecimals(row.conversionValue, t.conversionValue);
      merged.set(k, row);
    }
    // The feed has no text delivery event: a text's delivered is its sends (ADR 0055), so its
    // delivery rate is never read.
    for (const row of merged.values())
      if (row.sendChannel === "sms") row.delivered = row.recipients;
    return [...merged.values()].sort((a, b) =>
      a.date === b.date
        ? a.messageId === b.messageId
          ? a.sendChannel.localeCompare(b.sendChannel)
          : a.messageId.localeCompare(b.messageId)
        : a.date.localeCompare(b.date),
    );
  }
}
