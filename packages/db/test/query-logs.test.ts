// Query logs (migration 0016): each workspace sees and writes only its own rows, and the daily
// sweep deletes old rows in every workspace while keeping recent ones.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  createApiKey,
  postgresError,
  queryLogs,
  recordQuery,
  systemDatabase,
  workspaces,
  type Connection,
  type QueryLogEntry,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();

const entry = (keyId: string, over: Partial<QueryLogEntry> = {}): QueryLogEntry => ({
  keyId,
  clientId: null,
  status: 200,
  errorCode: null,
  metrics: ["spend", "roas"],
  options: ["compare"],
  granularity: "month",
  days: 31,
  rowCount: 1,
  durationMs: 12.4,
  ...over,
});

describe.runIf(adminUrl)("query logs", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  let admin: pg.Client;
  const keys: Record<string, string> = {};

  beforeAll(async () => {
    db = await migratedDatabase("backcast_query_logs");
    conn = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    for (const ws of [A, B]) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `q${ws.slice(0, 8)}` });
        keys[ws] = (await createApiKey(tx, ws, { name: "k", clientId: null })).keyId;
      });
    }
  }, 120_000);

  afterAll(async () => {
    await admin?.end();
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("records a query's field names and timings, and shows each workspace only its own", async () => {
    await conn.tenant.withWorkspace(A, (tx) => recordQuery(tx, A, entry(keys[A] as string)));
    await conn.tenant.withWorkspace(B, (tx) => recordQuery(tx, B, entry(keys[B] as string)));
    const seen = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(queryLogs));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      workspaceId: A,
      metrics: ["spend", "roas"],
      options: ["compare"],
      durationMs: 12,
      status: 200,
    });
  });

  it("never lets one workspace write into another's log", async () => {
    const error = await conn.tenant
      .withWorkspace(A, (tx) => recordQuery(tx, B, entry(keys[B] as string)))
      .catch((e: unknown) => e);
    expect(postgresError(error)?.code).toBe("42501");
  });

  it("never lets the app delete a log row: only the sweep does", async () => {
    const error = await conn.tenant
      .withWorkspace(A, (tx) => tx.delete(queryLogs))
      .catch((e: unknown) => e);
    expect(postgresError(error)?.code).toBe("42501");
  });

  it("sweeps rows past their time in every workspace, and keeps recent ones", async () => {
    await admin.query("update query_logs set created_at = now() - interval '40 days'");
    await conn.tenant.withWorkspace(A, (tx) => recordQuery(tx, A, entry(keys[A] as string)));
    expect(await system.sweepQueryLogs(new Date(Date.now() - 30 * 86_400_000))).toBe(2);
    const { rows } = await admin.query<{ n: string }>("select count(*) as n from query_logs");
    expect(rows[0]?.n).toBe("1");
  });
});
