// The dispatcher end to end on pg-boss: due connections across workspaces are queued once each,
// dispatching again never piles jobs onto a connection, and a workspace runs at most
// PER_WORKSPACE syncs at once.
import { randomUUID } from "node:crypto";
import {
  clients,
  connect,
  connectionLogins,
  connections,
  jobQueue,
  logins,
  systemDatabase,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dispatch, PER_WORKSPACE, startSyncs } from "../src/dispatch.ts";

const quiet = { info: () => {}, warn: () => {} };
const A = randomUUID();
const B = randomUUID();
const ofA: string[] = [];
const ofB: string[] = [];

describe.runIf(adminUrl)("sync dispatcher", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let app: Connection;
  let system: SystemDatabase;
  let boss: PgBoss;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const running = new Map<string, number>();
  const maxRunning = new Map<string, number>();
  const synced: string[] = [];
  const signals: AbortSignal[] = [];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_dispatch", { jobs: true });
    app = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    for (const [ws, list, n] of [
      [A, ofA, 4],
      [B, ofB, 1],
    ] as const) {
      const clientId = randomUUID();
      await app.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `w${ws.slice(0, 8)}` });
        await tx.insert(clients).values({
          workspaceId: ws,
          id: clientId,
          name: "client",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        // One login serving every connection of the workspace (ADR 0010).
        const loginId = randomUUID();
        await tx.insert(logins).values({
          workspaceId: ws,
          id: loginId,
          provider: "google-ads",
          label: "Google",
          identityKey: loginId,
        });
        for (let i = 0; i < n; i++) {
          const id = randomUUID();
          list.push(id);
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            clientId,
            provider: "google-ads",
            externalAccountId: id,
            name: "c",
          });
          await tx.insert(connectionLogins).values({
            workspaceId: ws,
            connectionId: id,
            loginId,
            provider: "google-ads",
            priority: 0,
          });
        }
      });
    }
    boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    await startSyncs({
      boss,
      system,
      providers: ["google-ads"],
      log: quiet,
      sync: async ({ workspaceId, connectionId, signal }) => {
        signals.push(signal);
        const now = (running.get(workspaceId) ?? 0) + 1;
        running.set(workspaceId, now);
        maxRunning.set(workspaceId, Math.max(maxRunning.get(workspaceId) ?? 0, now));
        await gate;
        running.set(workspaceId, (running.get(workspaceId) ?? 1) - 1);
        synced.push(connectionId);
      },
    });
  }, 120_000);

  afterAll(async () => {
    release?.();
    await boss?.stop({ graceful: false, close: true });
    await system?.close();
    await app?.close();
    await db?.drop();
  });

  const jobsByConnection = async () => {
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ id: string; n: number }>(
        `select data->>'connectionId' as id, count(*)::int as n from pgboss.job
         where name = 'sync.connection' and state in ('created', 'active', 'retry')
         group by 1`,
      );
      return new Map(rows.map((r) => [r.id, r.n]));
    } finally {
      await admin.end();
    }
  };

  it("queues due connections, never piles them up, and caps each workspace's running syncs", async () => {
    // Never-synced connections are due; the cap lets two of A's through per dispatch.
    expect(await dispatch({ boss, system, providers: ["google-ads"], log: quiet })).toBe(3);
    // Let the workers pick jobs up, then dispatch again while they're held.
    await new Promise((r) => setTimeout(r, 3000));
    await dispatch({ boss, system, providers: ["google-ads"], log: quiet });
    await dispatch({ boss, system, providers: ["google-ads"], log: quiet });
    for (const [id, n] of await jobsByConnection()) {
      // One running and one queued at most (the stately policy).
      expect(n, id).toBeLessThanOrEqual(2);
    }
    expect(maxRunning.get(A)).toBeLessThanOrEqual(PER_WORKSPACE);
    expect(running.get(A)).toBe(PER_WORKSPACE);
    expect(running.get(B)).toBe(1);

    release();
    const end = Date.now() + 20_000;
    while (new Set(synced).size < ofA.length + ofB.length && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 200));
    }
    // Every connection got synced, and A never ran more than the cap at once.
    expect(new Set(synced)).toEqual(new Set([...ofA, ...ofB]));
    expect(maxRunning.get(A)).toBe(PER_WORKSPACE);
    // Each sync gets its job's signal, live while it runs.
    expect(signals.every((sig) => sig instanceof AbortSignal)).toBe(true);
  }, 60_000);
});
