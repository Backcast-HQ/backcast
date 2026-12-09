// The raw destination: real syncs through the SDK's reference runner, landing in raw.records with
// delete-and-insert, tenant isolation and contract errors for rows the warehouse refuses.
import { randomUUID } from "node:crypto";
import {
  ContractViolationError,
  defineStream,
  PermanentError,
  runSync,
  type ConnectorDefinition,
  type StreamDefinition,
} from "@backcast/connectors-sdk";
import { fakeAdsConnector, fakeAdsServer, testContext } from "@backcast/connectors-sdk/testing";
import {
  clients,
  connect,
  connections,
  rawRecords,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { rawDestination } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();

const sale = z.object({
  date: z.string(),
  saleId: z.string(),
  orderId: z.string(),
  happenedAt: z.string(),
  amount: z.string(),
});
type Sale = z.infer<typeof sale>;
const line = (saleId: string, orderId: string, date: string, amount: string): Sale => ({
  date,
  saleId,
  orderId,
  happenedAt: `${date}T15:00:00Z`,
  amount,
});
const salesStream = (read: () => Sale[]): StreamDefinition =>
  defineStream({
    name: "sales",
    grain: "record",
    timeZone: "account",
    timestampColumn: "happenedAt",
    restateBy: "orderId",
    restatementWindowDays: 30,
    rowSchema: sale,
    key: ["saleId"],
    read: async () => ({ rows: read(), cursor: null }),
  });

const adsContext = (connectionId: string) =>
  testContext({
    config: { accountId: "1234" },
    credentials: { apiToken: "test-token-123" },
    http: fakeAdsServer().handler,
    connectionId,
  });
const syncOpts = (mode: "incremental" | "backfill" = "incremental") => ({
  today: "2026-12-07",
  mode,
  state: null,
  now: () => "2026-12-07T12:00:00Z",
  sleep: async () => {},
});

describe.runIf(adminUrl)("raw destination", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const dest = (workspaceId: string, streams = fakeAdsConnector.streams) =>
    rawDestination({ db: conn, workspaceId, runId: randomUUID(), streams });
  const rowsOf = (workspaceId: string, connectionId: string, stream: string) =>
    conn.tenant.withWorkspace(workspaceId, (tx) =>
      tx
        .select()
        .from(rawRecords)
        .where(
          sql`${rawRecords.connectionId} = ${connectionId} and ${rawRecords.stream} = ${stream}`,
        ),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_raw_dest");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug, c] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const client = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(clients).values({
          workspaceId: ws,
          id: client,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: c,
          clientId: client,
          provider: "google-ads",
          externalAccountId: `${slug}-1`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("lands a sync, and the same sync again leaves the same rows", async () => {
    const first = await runSync(
      fakeAdsConnector,
      "ad_performance_daily",
      adsContext(connA),
      dest(A),
      syncOpts(),
    );
    expect(first.error).toBeUndefined();
    const landed = await rowsOf(A, connA, "ad_performance_daily");
    expect(landed.length).toBe(first.windows.reduce((n, w) => n + w.rows, 0));
    expect(landed[0]?.rowKey).toMatch(/^\["c[12]"\]$/);
    expect(landed[0]?.payload).toMatchObject({ currency: "USD" });

    const second = await runSync(
      fakeAdsConnector,
      "ad_performance_daily",
      adsContext(connA),
      dest(A),
      syncOpts(),
    );
    expect(second.error).toBeUndefined();
    expect((await rowsOf(A, connA, "ad_performance_daily")).length).toBe(landed.length);
  });

  it("creates the partitions a backfill reaches", async () => {
    const result = await runSync(
      fakeAdsConnector,
      "ad_performance_daily",
      adsContext(connA),
      dest(A),
      syncOpts("backfill"),
    );
    expect(result.error).toBeUndefined();
    const oldest = result.windows.at(-1)?.window.from ?? "";
    const rows = await rowsOf(A, connA, "ad_performance_daily");
    expect(rows.some((r) => r.date === oldest)).toBe(true);
  });

  it("keeps each workspace's rows to itself", async () => {
    await runSync(fakeAdsConnector, "ad_performance_daily", adsContext(connB), dest(B), syncOpts());
    expect(await rowsOf(A, connB, "ad_performance_daily")).toEqual([]);
    expect((await raw.query("select * from raw.records")).rows).toEqual([]);
    // A's destination can't write B's connection: RLS and the connection key refuse it, for good.
    await expect(
      dest(A).replaceWindow(
        connB,
        "ad_performance_daily",
        { from: "2026-12-01", to: "2026-12-01" },
        [{ date: "2026-12-01", campaignId: "c1" } as never],
      ),
    ).rejects.toBeInstanceOf(PermanentError);
    const bRows = await rowsOf(B, connB, "ad_performance_daily");
    expect(bRows.length).toBeGreaterThan(0);
  });

  it("replaces a whole order, including lines from months before the window", async () => {
    let reads = [line("s1", "o1", "2026-06-01", "100"), line("s2", "o2", "2026-12-01", "50")];
    const stream = salesStream(() => reads);
    const connector = { ...fakeAdsConnector, streams: [stream] } as ConnectorDefinition;
    const run = () =>
      runSync(connector, "sales", adsContext(connA), dest(A, [stream]), {
        ...syncOpts(),
        today: "2026-12-10",
      });
    expect((await run()).error).toBeUndefined();
    // A return on o1: the read brings every line of o1, the June line restated with a new amount.
    reads = [line("s1", "o1", "2026-06-01", "90"), line("s3", "o1", "2026-12-10", "-40")];
    expect((await run()).error).toBeUndefined();
    const rows = await rowsOf(A, connA, "sales");
    expect(rows.map((r) => [r.rowKey, r.groupKey, r.payload.amount]).sort()).toEqual([
      ['["s1"]', "o1", "90"],
      ['["s2"]', "o2", "50"],
      ['["s3"]', "o1", "-40"],
    ]);
  });

  it("refuses rows the warehouse can't hold as contract violations, and writes nothing", async () => {
    const d = dest(A);
    const window = { from: "2026-11-01", to: "2026-11-01" };
    const before = await d.countRows(connA, "ad_performance_daily", window);
    const long = { date: "2026-11-01", campaignId: "x".repeat(3000) };
    await expect(
      d.replaceWindow(connA, "ad_performance_daily", window, [long]),
    ).rejects.toBeInstanceOf(ContractViolationError);
    await expect(
      d.replaceWindow(connA, "ad_performance_daily", window, [{ date: "2026-11-01" }]),
    ).rejects.toThrow(/campaignId is missing/);
    // A NUL character can never be stored in jsonb, and a multibyte key can be too big in bytes.
    await expect(
      d.replaceWindow(connA, "ad_performance_daily", window, [
        { date: "2026-11-01", campaignId: "c9", name: "bad\u0000name" } as never,
      ]),
    ).rejects.toBeInstanceOf(ContractViolationError);
    await expect(
      d.replaceWindow(connA, "ad_performance_daily", window, [
        { date: "2026-11-01", campaignId: "東".repeat(1000) } as never,
      ]),
    ).rejects.toThrow(/over 2000 bytes/);
    await expect(
      d.replaceWindow(connA, "ad_performance_daily", { from: "1999-12-31", to: "1999-12-31" }, [
        { date: "1999-12-31", campaignId: "c1" } as never,
      ]),
    ).rejects.toThrow(/outside what the warehouse holds/);
    await expect(d.replaceWindow(connA, "nope", window, [])).rejects.toBeInstanceOf(
      ContractViolationError,
    );
    await expect(
      d.replaceGroups(connA, "ad_performance_daily", "campaignId", [], []),
    ).rejects.toThrow(/restates by date/);
    expect(await d.countRows(connA, "ad_performance_daily", window)).toBe(before);
  });

  it("lets overlapping loads of one stream take turns instead of colliding", async () => {
    const window = { from: "2026-10-01", to: "2026-10-01" };
    const rows = [
      { date: "2026-10-01", campaignId: "c1" },
      { date: "2026-10-01", campaignId: "c2" },
    ];
    await Promise.all(
      Array.from({ length: 4 }, () =>
        dest(A).replaceWindow(connA, "ad_performance_daily", window, rows as never),
      ),
    );
    expect(await dest(A).countRows(connA, "ad_performance_daily", window)).toBe(2);
  });

  it("deletes a connection's raw rows with the connection", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, connB)),
    );
    expect(await rowsOf(B, connB, "ad_performance_daily")).toEqual([]);
  });
});
