// The raw warehouse schema (migration 0005): isolation through the partitioned parent, no way in
// through a partition, and bounded partition creation.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clients,
  connect,
  connections,
  postgresError,
  rawRecords,
  rowKey,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const record = (workspaceId: string, connectionId: string, date: string, key: string) => ({
  workspaceId,
  connectionId,
  stream: "orders",
  date,
  rowKey: rowKey([key, 1]),
  groupKey: key,
  payload: { orderId: key, amount: "12.50" },
  runId: run,
});

describe.runIf(adminUrl)("raw warehouse schema", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const ensure = (from: string, to: string, table = "raw.records") =>
    conn.tenant.withWorkspace(A, async (tx) => {
      const result = await tx.execute<{ created: number }>(
        sql`select ensure_month_partitions(${table}::regclass, ${from}::date, ${to}::date) as created`,
      );
      return result.rows[0]?.created;
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_raw");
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
          provider: "shopify",
          externalAccountId: `${slug}.myshopify.com`,
          name: slug,
        });
      });
    }
    await ensure("2026-01-01", "2026-03-31");
    for (const [ws, c] of [
      [A, connA],
      [B, connB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, (tx) =>
        tx
          .insert(rawRecords)
          .values([record(ws, c, "2026-01-15", "o1"), record(ws, c, "2026-03-02", "o2")]),
      );
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("creates monthly partitions once, through the app role", async () => {
    expect(await ensure("2026-03-10", "2026-05-01")).toBe(2); // April and May; March exists
    expect(await ensure("2026-01-01", "2026-05-31")).toBe(0);
    const { rows } = await raw.query<{ name: string }>(
      `select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid
       where i.inhparent = 'raw.records'::regclass order by 1`,
    );
    expect(rows.map((r) => r.name)).toEqual([
      "records_p202601",
      "records_p202602",
      "records_p202603",
      "records_p202604",
      "records_p202605",
    ]);
  });

  it("refuses tables outside the warehouse, reversed ranges and far-off dates", async () => {
    const codes = await Promise.all([
      failure(ensure("2026-01-01", "2026-01-31", "public.clients")),
      failure(ensure("2026-03-01", "2026-01-01")),
      failure(ensure("1999-12-01", "2026-01-01")),
      failure(ensure("2026-01-01", "2199-01-01")),
    ]);
    expect(codes.map((f) => f?.code)).toEqual(["P0001", "P0001", "P0001", "P0001"]);
  });

  it("refuses a row for a month with no partition", async () => {
    const f = await failure(
      conn.tenant.withWorkspace(A, (tx) =>
        tx.insert(rawRecords).values(record(A, connA, "2025-06-01", "old")),
      ),
    );
    expect(f?.code).toBe("23514");
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    const seen = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(rawRecords).orderBy(rawRecords.date),
    );
    expect(seen.map((r) => [r.connectionId, r.groupKey])).toEqual([
      [connA, "o1"],
      [connA, "o2"],
    ]);
    expect((await raw.query("select * from raw.records")).rows).toEqual([]);
  });

  it("can't be read or written through a partition", async () => {
    await raw.query("begin");
    await raw.query("select set_config('app.workspace_id', $1, true)", [A]);
    const f = postgresError(
      await raw.query("select * from raw.records_p202601").then(
        () => undefined,
        (e: unknown) => e,
      ),
    );
    await raw.query("rollback");
    expect(f?.code).toBe("42501");
  });

  it("refuses writes into another workspace and deletes only its own rows", async () => {
    const f = await failure(
      conn.tenant.withWorkspace(A, (tx) =>
        tx.insert(rawRecords).values(record(B, connB, "2026-01-20", "sneaky")),
      ),
    );
    expect(f?.code).toBe("42501");
    const deleted = await conn.tenant.withWorkspace(A, (tx) =>
      tx.delete(rawRecords).where(eq(rawRecords.connectionId, connB)).returning(),
    );
    expect(deleted).toEqual([]);
    const bRows = await conn.tenant.withWorkspace(B, (tx) => tx.select().from(rawRecords));
    expect(bRows).toHaveLength(2);
  });

  it("waits instead of colliding when two loaders create the same months", async () => {
    const counts = await Promise.all([
      ensure("2026-06-01", "2026-08-31"),
      ensure("2026-06-15", "2026-08-01"),
    ]);
    expect(counts.sort()).toEqual([0, 3]);
  });

  it("builds row keys that can't collide", () => {
    expect(rowKey(["a\u001fb", "c"])).not.toBe(rowKey(["a", "b\u001fc"]));
    expect(rowKey(["a,b"])).not.toBe(rowKey(["a", "b"]));
    expect(() => rowKey([])).toThrow(/at least one/);
    expect(() => rowKey([0.1])).toThrow(/use a string/);
  });

  it("keeps the connection foreign key on attached partitions", async () => {
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      const fks = await admin.query<{ name: string }>(
        `select c.relname as name from pg_constraint k join pg_class c on c.oid = k.conrelid
         where k.contype = 'f' and c.relname like 'records_p%' order by 1`,
      );
      expect(fks.rows.map((r) => r.name)).toContain("records_p202601");
    } finally {
      await admin.end();
    }
  });

  it("keeps one row per connection, stream, day and key", async () => {
    const f = await failure(
      conn.tenant.withWorkspace(A, (tx) =>
        tx.insert(rawRecords).values(record(A, connA, "2026-01-15", "o1")),
      ),
    );
    expect(f?.code).toBe("23505");
  });
});
