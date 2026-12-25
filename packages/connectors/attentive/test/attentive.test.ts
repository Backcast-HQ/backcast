import { readdirSync, readFileSync } from "node:fs";
import { AccessDeniedError, PermanentError } from "@backcast/connectors-sdk";
import { testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import {
  accountOf,
  attentiveConnector,
  credentialsSchema,
  csvRecords,
  feedFile,
  feedInstant,
  FeedTally,
  hostAndPort,
  messageRow,
  readMessages,
  type FeedSession,
  type MessageRow,
  type OpenFeed,
} from "../src/index.ts";
import { CONFIG, CREDENTIALS, FEED_DIR, fixtureFeed, noHttp } from "./fixture-feed.ts";

const ctx = (over: { config?: typeof CONFIG; zone?: string } = {}) =>
  testContext({
    config: over.config ?? CONFIG,
    credentials: CREDENTIALS,
    http: noHttp,
    accountTimeZone: over.zone ?? "America/Denver",
  });

async function* chunks(text: string, size: number) {
  for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
}
const parse = async (text: string, size = text.length || 1) => {
  const out: string[][] = [];
  for await (const r of csvRecords(chunks(text, size))) out.push(r);
  return out;
};

/** A one-file feed, for rows the fixtures don't hold. */
const oneFile =
  (name: string, text: string): OpenFeed =>
  async () =>
    ({
      list: async () => [{ name, path: name }],
      read: () => chunks(text, 1000),
      close: () => {},
    }) satisfies FeedSession;

const pick = (rows: MessageRow[], date: string, id: string) =>
  rows.filter((r) => r.date === date && r.messageId === id);

describe("feed files", () => {
  it("are named by feed and day, and nothing else is read", () => {
    expect(feedFile("examplestore_attentive_email_SMS_20261212.csv")).toEqual({
      kind: "events",
      date: "2026-12-12",
    });
    expect(feedFile("examplestore_attentive_conversions_20261212.csv")).toEqual({
      kind: "conversions",
      date: "2026-12-12",
    });
    expect(feedFile("examplestore_attentive_subscribers_20261219.csv")).toBeNull();
    expect(feedFile("examplestore_attentive_email_SMS_20261332.csv")).toBeNull();
    expect(feedFile("notes.txt")).toBeNull();
  });

  it("parse as CSV wherever the chunks split, quotes and line breaks included", async () => {
    const text = '﻿a,b,c\r\n1,"two, ""2""",3\r\n"x\r\ny",,\n\nlast,"",z';
    const want = [
      ["a", "b", "c"],
      ["1", 'two, "2"', "3"],
      ["x\r\ny", "", ""],
      ["last", "", "z"],
    ];
    for (const size of [1, 2, 3, 5, 7, 100]) expect(await parse(text, size)).toEqual(want);
    await expect(parse('a,"open')).rejects.toThrow(PermanentError);
  });

  it("read Attentive's instants as UTC, with or without an offset", () => {
    const at = Date.parse("2026-12-12T19:05:00Z");
    expect(feedInstant("2026-12-12T19:05:00+00:00")).toBe(at);
    expect(feedInstant("2026-12-12T19:05:00")).toBe(at);
    expect(feedInstant("2026-12-12 19:05:00")).toBe(at);
    expect(feedInstant("2026-12-12T12:05:00-0700")).toBe(at);
    // Attentive's sample Conversions file.
    expect(feedInstant("12/12/26 19:05")).toBe(at);
    expect(feedInstant("2/30/26 1:00")).toBeNull();
    expect(feedInstant("yesterday")).toBeNull();
  });
});

describe("counting the feeds", () => {
  const window = { from: "2026-12-09", to: "2026-12-19" };

  it("counts a text campaign: sends as delivered, clicks, an opt-out and its orders", async () => {
    const rows = await readMessages(fixtureFeed(), ctx(), window, "ONE_TIME");
    expect(pick(rows, "2026-12-12", "9001")).toEqual([
      {
        date: "2026-12-12",
        messageId: "9001",
        messageName: "Example weekend sale",
        sendChannel: "sms",
        recipients: 4,
        // No text delivery event: delivered is the sends.
        delivered: 4,
        bounced: 0,
        opens: 0,
        // One click names TEXT, the other names no channel and takes the message's.
        clicks: 2,
        unsubscribes: 1,
        conversionMetricId: "attentive_attributed_order",
        conversions: 2,
        conversionValue: "90.99",
        currency: "USD",
      },
    ]);
  });

  it("counts an email campaign from the email events", async () => {
    const rows = await readMessages(fixtureFeed(), ctx(), window, "ONE_TIME");
    expect(pick(rows, "2026-12-18", "9002")).toEqual([
      expect.objectContaining({
        sendChannel: "email",
        recipients: 3,
        delivered: 2,
        bounced: 1,
        opens: 2,
        clicks: 2,
        conversions: 1,
        conversionValue: "129.99",
      }),
    ]);
    // A campaign's results never land in the journeys' stream.
    const journeys = await readMessages(fixtureFeed(), ctx(), window, "AUTOMATED");
    expect(journeys.every((r) => r.messageId === "9100" || r.messageId === "9200")).toBe(true);
  });

  it("counts each event on its day in the brand's zone", async () => {
    const rows = await readMessages(fixtureFeed(), ctx(), window, "AUTOMATED");
    // 20:00 UTC on the 12th, and 06:30 UTC on the 13th, are both the 12th in Denver.
    expect(pick(rows, "2026-12-12", "9100")).toEqual([
      expect.objectContaining({ sendChannel: "sms", recipients: 2, delivered: 2, clicks: 1 }),
    ]);
    // In UTC the same day has the morning and evening receipts of the 12th.
    const utc = await readMessages(fixtureFeed(), ctx({ zone: "UTC" }), window, "AUTOMATED");
    expect(pick(utc, "2026-12-12", "9100")[0]?.recipients).toBe(2);
    // Orders on the order's day: the 12th's 21:00 UTC order is the 12th in Denver.
    expect(pick(rows, "2026-12-12", "9100")[0]?.conversionValue).toBe("62.99");
  });

  it("reads the order value from total where a file names it so", async () => {
    const rows = await readMessages(fixtureFeed(), ctx(), window, "AUTOMATED");
    expect(pick(rows, "2026-12-16", "9200")).toEqual([
      expect.objectContaining({ sendChannel: "email", conversions: 1, conversionValue: "40" }),
    ]);
  });

  it("leaves out days that may reach back before the feed's first file", async () => {
    const rows = await readMessages(
      fixtureFeed(),
      ctx(),
      { from: "2026-12-01", to: "2026-12-10" },
      "AUTOMATED",
    );
    expect([...new Set(rows.map((r) => r.date))]).toEqual(["2026-12-09", "2026-12-10"]);
  });

  it("reads only the files around the window", async () => {
    const opened: string[] = [];
    await readMessages(
      fixtureFeed({ opened }),
      ctx(),
      { from: "2026-12-12", to: "2026-12-12" },
      "ONE_TIME",
    );
    const days = [...new Set(opened.map((p) => feedFile(p)?.date))].sort();
    expect(days).toEqual(["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"]);
  });

  it("keeps no subscriber data: no phone, email or client id reaches a row or a log", async () => {
    const c = ctx();
    const rows = [
      ...(await readMessages(fixtureFeed(), c, window, "ONE_TIME")),
      ...(await readMessages(fixtureFeed(), c, window, "AUTOMATED")),
    ];
    expect(rows.length).toBeGreaterThan(10);
    // The fixtures' made-up subscribers, read back from the files themselves.
    const pii = new Set<string>();
    for (const name of readdirSync(FEED_DIR).filter((n) => feedFile(n))) {
      const [header = [], ...records] = await parse(readFileSync(new URL(name, FEED_DIR), "utf8"));
      for (const column of ["phone", "email", "client_id", "visitor_id", "subscriber_id", "uuid"]) {
        const i = header.indexOf(column);
        for (const r of records) if (i >= 0 && r[i]) pii.add(r[i]);
      }
    }
    expect(pii.size).toBeGreaterThan(20);
    const text = JSON.stringify({ rows, logs: c.logs });
    expect([...pii].filter((v) => text.includes(v))).toEqual([]);
    // Each row is exactly the row schema: nothing else rides along.
    for (const r of rows)
      expect(Object.keys(r).sort()).toEqual(Object.keys(messageRow.shape).sort());
  });

  it("fails loudly on a file it can't read, never guessing", async () => {
    const name = "x_attentive_email_SMS_20261212.csv";
    const read = (text: string) => readMessages(oneFile(name, text), ctx(), window, "ONE_TIME");
    await expect(read("type,message_id\r\nMESSAGE_RECEIPT,1\r\n")).rejects.toThrow(
      /no timestamp or message_id column/,
    );
    await expect(
      read("type,timestamp,message_id,message_type\r\nMESSAGE_RECEIPT,soon,1,ONE_TIME\r\n"),
    ).rejects.toThrow(/timestamp it can't read on row 2/);
    const conversions = "x_attentive_conversions_20261212.csv";
    await expect(
      readMessages(
        oneFile(
          conversions,
          "timestamp,message_id,message_type,amount\r\n2026-12-12T10:00:00,1,ONE_TIME,$5\r\n",
        ),
        ctx(),
        window,
        "ONE_TIME",
      ),
    ).rejects.toThrow(/order value it can't read/);
  });

  it("skips a text receipt marked as an email, and message types other than campaigns and journeys", async () => {
    const tally = new FeedTally("UTC");
    const text =
      "type,timestamp,message_id,message_type,subscription_channel\r\n" +
      "MESSAGE_RECEIPT,2026-12-12T10:00:00Z,1,ONE_TIME,EMAIL\r\n" +
      "MESSAGE_RECEIPT,2026-12-12T10:00:00Z,2,HELP,\r\n" +
      "MESSAGE_RECEIPT,2026-12-12T10:00:00Z,3,ONE_TIME,\r\n";
    await tally.add("events", "f.csv", csvRecords(chunks(text, 10)));
    expect(tally.rows({ from: "2026-12-12", to: "2026-12-12" }, "ONE_TIME", null)).toEqual([
      expect.objectContaining({ messageId: "3", sendChannel: "sms", recipients: 1 }),
    ]);
  });
});

describe("the connection", () => {
  it("is one SFTP login's account, named by its Attentive domain", async () => {
    const connector = attentiveConnector(fixtureFeed());
    const c = ctx();
    expect(await connector.listAccounts?.(c)).toEqual([
      {
        id: "examplestore@sftp.example.com",
        name: "Attentive (examplestore)",
        timeZone: null,
        currency: null,
      },
    ]);
  });

  it("refuses credentials for another account than the one configured", async () => {
    const connector = attentiveConnector(fixtureFeed());
    const other = ctx({ config: { ...CONFIG, account: "someone@sftp.example.com" } });
    await expect(connector.check(other)).rejects.toThrow(AccessDeniedError);
    await expect(
      readMessages(fixtureFeed(), other, { from: "2026-12-12", to: "2026-12-12" }, "ONE_TIME"),
    ).rejects.toThrow(AccessDeniedError);
  });

  it("takes a password or a private key, and a host with its port", () => {
    expect(credentialsSchema.safeParse({ host: "sftp.example.com", username: "u" }).success).toBe(
      false,
    );
    expect(
      credentialsSchema.safeParse({ host: "sftp.example.com:2222", username: "u", privateKey: "k" })
        .success,
    ).toBe(true);
    expect(
      credentialsSchema.safeParse({
        host: "https://sftp.example.com",
        username: "u",
        password: "p",
      }).success,
    ).toBe(false);
    expect(hostAndPort("SFTP.Example.com:2222")).toEqual({ host: "sftp.example.com", port: 2222 });
    expect(hostAndPort("[2001:db8::1]")).toEqual({ host: "2001:db8::1", port: 22 });
    expect(accountOf({ host: "sftp.example.com:22", username: "u" })).toBe("u@sftp.example.com");
    expect(accountOf({ host: "sftp.example.com:2222", username: "u" })).toBe(
      "u@sftp.example.com:2222",
    );
  });
});
