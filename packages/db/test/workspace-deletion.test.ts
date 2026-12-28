// Scheduling a workspace's deletion (ADR 0039, migration 0075): an owner schedules and cancels it
// inside their own workspace only; a host's deleteWorkspace schedules, moves only earlier, and
// shreds the data keys at once when asked to; and a scheduled workspace is locked against API keys,
// share links, invitations and scheduled syncs (the worker's tests cover syncs).
import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  cancelWorkspaceDeletion,
  connect,
  createApiKey,
  deleteWorkspace,
  DELETION_WINDOW_DAYS,
  envMasterKeyring,
  memberships,
  operateAsSessions,
  scheduleWorkspaceDeletion,
  startOperateAs,
  systemDatabase,
  users,
  Vault,
  workspaceDeletion,
  workspaceDeletionServices,
  workspaceDeletions,
  workspaceKeys,
  workspaces,
  type Connection,
  type ScopedTx,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const DAY = 86_400_000;

describe("workspaceDeletionServices", () => {
  it("rejects each call without the system role, and hands the rest to the store", async () => {
    const none = workspaceDeletionServices(() => undefined);
    await expect(none.deleteWorkspace(randomUUID())).rejects.toThrow(/DATABASE_SYSTEM_URL/);
    await expect(none.cancelWorkspaceDeletion(randomUUID())).rejects.toThrow(/DATABASE_SYSTEM_URL/);
    const asked: unknown[] = [];
    const store = {
      schedule: async (id: string, options?: unknown) => {
        asked.push(["schedule", id, options]);
        return { status: "missing" } as const;
      },
      cancel: async (id: string) => {
        asked.push(["cancel", id]);
        return true;
      },
    };
    const services = workspaceDeletionServices(() => ({
      workspaceDeletions: store as unknown as SystemDatabase["workspaceDeletions"],
    }));
    expect(await services.deleteWorkspace("w1", { immediately: true })).toEqual({
      status: "missing",
    });
    expect(await services.cancelWorkspaceDeletion("w1")).toBe(true);
    expect(asked).toEqual([
      ["schedule", "w1", { immediately: true }],
      ["cancel", "w1"],
    ]);
  });
});

describe.runIf(adminUrl)("scheduling a workspace's deletion", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  let systemPool: pg.Pool;
  let host: ReturnType<typeof drizzle>;
  let vault: Vault;
  const A = randomUUID();
  const B = randomUUID();
  const owner = randomUUID();
  const brandA = randomUUID();
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) =>
    conn.tenant.withWorkspace(ws, fn);
  const keysOf = async (ws: string) =>
    (await host.select().from(workspaceKeys).where(eq(workspaceKeys.workspaceId, ws))).length;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_workspace_deletion");
    conn = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    systemPool = new pg.Pool({ connectionString: db.systemUrl, max: 2 });
    host = drizzle(systemPool);
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    await conn.tenant.withUser(owner, (tx) =>
      tx.insert(users).values({ id: owner, email: `${owner}@example.com` }),
    );
    for (const ws of [A, B]) {
      await inWs(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `del-${ws.slice(0, 8)}` });
        await tx.insert(memberships).values({ workspaceId: ws, userId: owner, role: "owner" });
        // A data key, as the first sealed value makes one.
        await vault.encrypt(tx, "secret", "test");
      });
    }
    await inWs(A, (tx) =>
      tx.insert(brands).values({
        workspaceId: A,
        id: brandA,
        name: "brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      }),
    );
  });

  afterAll(async () => {
    await conn?.close();
    await system?.close();
    await systemPool?.end();
    await db?.drop();
  });

  it("schedules for an owner a week out, once, in their own workspace only", async () => {
    // From workspace B, A's row isn't there to schedule.
    await expect(inWs(B, (tx) => scheduleWorkspaceDeletion(tx, A, owner))).rejects.toThrow(
      /isn't there/,
    );
    expect(await inWs(A, (tx) => workspaceDeletion(tx, A))).toBeNull();

    const before = Date.now();
    const first = await inWs(A, (tx) => scheduleWorkspaceDeletion(tx, A, owner));
    expect(first.origin).toBe("owner");
    expect(first.requestedBy).toBe(owner);
    const wait = first.deleteAfter.getTime() - first.requestedAt.getTime();
    expect(wait).toBe(DELETION_WINDOW_DAYS * DAY);
    expect(first.requestedAt.getTime()).toBeGreaterThan(before - 60_000);
    // Asking again keeps the first request.
    expect(await inWs(A, (tx) => scheduleWorkspaceDeletion(tx, A, owner))).toEqual(first);
    // B is untouched.
    expect(await inWs(B, (tx) => workspaceDeletion(tx, B))).toBeNull();
  });

  it("locks the workspace against its API keys and sessions as a member, and no other", async () => {
    const keyB = await inWs(B, (tx) => createApiKey(tx, B, { name: "b", brandId: null }));
    expect(await system.authenticateApiKey(keyB.token)).not.toBeNull();
    const keyLocked = await inWs(A, (tx) => createApiKey(tx, A, { name: "a", brandId: null }));
    expect(await system.authenticateApiKey(keyLocked.token)).toBeNull();
    // Nor does a session as a member start in it.
    const request = (workspaceId: string) => ({
      workspaceId,
      userId: owner,
      staff: { name: "Sam", email: "sam@example.com" },
      reason: "Support ticket",
    });
    await expect(inWs(A, (tx) => startOperateAs(tx, "host", request(A)))).rejects.toThrow(
      /scheduled for deletion/,
    );
    await expect(inWs(B, (tx) => startOperateAs(tx, "host", request(B)))).resolves.toBeTruthy();
  });

  it("cancels for an owner only within their own workspace and only before its time", async () => {
    expect(await inWs(B, (tx) => cancelWorkspaceDeletion(tx, A))).toBe(false);
    expect(await inWs(A, (tx) => workspaceDeletion(tx, A))).not.toBeNull();
    expect(await inWs(A, (tx) => cancelWorkspaceDeletion(tx, A))).toBe(true);
    expect(await inWs(A, (tx) => workspaceDeletion(tx, A))).toBeNull();
    expect(await inWs(A, (tx) => cancelWorkspaceDeletion(tx, A))).toBe(false);

    // Once its time has come, the purge may have started: no canceling then.
    await deleteWorkspace(host, A, { after: new Date(Date.now() - 1000) });
    expect(await inWs(A, (tx) => cancelWorkspaceDeletion(tx, A))).toBe(false);
    expect(await cancelWorkspaceDeletion(host, A)).toBe(false);
    // Reset for the tests below, as an operator would.
    await host
      .update(workspaces)
      .set({ deletionRequestedAt: null, deletionOrigin: null, deleteAfter: null })
      .where(eq(workspaces.id, A));
  });

  it("schedules for a host with the same window, and only ever moves it earlier", async () => {
    const session = await inWs(A, (tx) =>
      startOperateAs(tx, "host", {
        workspaceId: A,
        userId: owner,
        staff: { name: "Sam", email: "sam@example.com" },
        reason: "Support ticket",
      }),
    );
    const first = await deleteWorkspace(host, A);
    // The session it had running ends, for the operate-as sweep to tell the host.
    const [ended] = await host
      .select({ reason: operateAsSessions.endReason })
      .from(operateAsSessions)
      .where(eq(operateAsSessions.id, session.sessionId));
    expect(ended?.reason).toBe("ended");
    expect(first.status).toBe("scheduled");
    const scheduled = await inWs(A, (tx) => workspaceDeletion(tx, A));
    expect(scheduled?.origin).toBe("host");
    expect(scheduled?.requestedBy).toBeNull();
    expect((scheduled?.deleteAfter.getTime() ?? 0) - (scheduled?.requestedAt.getTime() ?? 0)).toBe(
      DELETION_WINDOW_DAYS * DAY,
    );
    const later = await deleteWorkspace(host, A, { after: new Date(Date.now() + 30 * DAY) });
    expect(later).toEqual(first);
    const sooner = new Date(Date.now() + DAY);
    expect(await deleteWorkspace(host, A, { after: sooner })).toEqual({
      status: "scheduled",
      deleteAfter: sooner,
    });
    // A host can cancel within the window too.
    expect(await cancelWorkspaceDeletion(host, A)).toBe(true);
    expect(await keysOf(A)).toBe(1);
  });

  it("shreds the data keys in the host's transaction when deleting immediately", async () => {
    const result = await systemPool.connect().then(async (client) => {
      try {
        await client.query("begin");
        const tx = drizzle(client);
        const r = await deleteWorkspace(tx, A, { immediately: true });
        await client.query("commit");
        return r;
      } finally {
        client.release();
      }
    });
    expect(result.status).toBe("scheduled");
    expect(await keysOf(A)).toBe(0);
    // Started: no cancel wins now, even with its time moved back out.
    await host
      .update(workspaces)
      .set({ deleteAfter: new Date(Date.now() + DAY) })
      .where(eq(workspaces.id, A));
    expect(await cancelWorkspaceDeletion(host, A)).toBe(false);
    await host
      .update(workspaces)
      .set({ deleteAfter: sql`now()` })
      .where(eq(workspaces.id, A));
    expect(await keysOf(B)).toBe(1);
    const [tomb] = await host
      .select()
      .from(workspaceDeletions)
      .where(eq(workspaceDeletions.workspaceId, A));
    expect(tomb?.origin).toBe("host");
    expect(tomb?.purgedAt).toBeNull();
    // Due now, for the sweep.
    expect((await system.workspaceDeletions.due(10)).map((d) => d.workspaceId)).toEqual([A]);
  });

  it("answers missing for a workspace that never was, and refuses a bad id or date", async () => {
    expect(await deleteWorkspace(host, randomUUID())).toEqual({ status: "missing" });
    await expect(deleteWorkspace(host, "not-a-uuid")).rejects.toThrow(/UUID/);
    await expect(deleteWorkspace(host, B, { after: new Date(Number.NaN) })).rejects.toThrow(
      /valid date/,
    );
  });

  it("keeps the app role away from the tombstone and the data keys", async () => {
    await expect(inWs(A, (tx) => tx.select().from(workspaceDeletions))).rejects.toThrow();
    await expect(
      inWs(B, (tx) => tx.delete(workspaceKeys).where(eq(workspaceKeys.workspaceId, B))),
    ).rejects.toThrow();
  });

  it("schedules and cancels for a plugin through the system role", async () => {
    const after = new Date(Date.now() + 3 * DAY);
    expect(await system.workspaceDeletions.schedule(B, { after })).toEqual({
      status: "scheduled",
      deleteAfter: after,
    });
    expect((await inWs(B, (tx) => workspaceDeletion(tx, B)))?.origin).toBe("host");
    expect(await system.workspaceDeletions.cancel(B)).toBe(true);
    expect(await inWs(B, (tx) => workspaceDeletion(tx, B))).toBeNull();
  });

  it("announces each request once, again when moved earlier, and never one deleted at once", async () => {
    const unannounced = async () =>
      (await system.workspaceDeletions.unannounced(10)).map((n) => n.workspaceId);
    // A was deleted at once above: its owners hear only when it's gone.
    expect(await unannounced()).not.toContain(A);
    await deleteWorkspace(host, B);
    const notice = (await system.workspaceDeletions.unannounced(10)).find(
      (n) => n.workspaceId === B,
    );
    expect(notice?.origin).toBe("host");
    const requestedAt = notice?.requestedAt ?? new Date();
    expect(await system.workspaceDeletions.markAnnounced(B, requestedAt)).toBe(true);
    expect(await system.workspaceDeletions.markAnnounced(B, requestedAt)).toBe(false);
    expect(await unannounced()).not.toContain(B);
    await deleteWorkspace(host, B, { after: new Date(Date.now() + 30 * DAY) });
    expect(await unannounced()).not.toContain(B);
    await deleteWorkspace(host, B, { after: new Date(Date.now() + DAY) });
    expect(await unannounced()).toContain(B);
    expect(await cancelWorkspaceDeletion(host, B)).toBe(true);
  });
});
