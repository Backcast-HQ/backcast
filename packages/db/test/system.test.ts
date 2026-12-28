// Due syncs, as the dispatcher sees them through backcast_system: every workspace's connections,
// fairest first, and never the ones that shouldn't be called yet.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connectionLogins,
  connections,
  jobQueue,
  jobs,
  logins,
  sendJob,
  syncState,
  systemDatabase,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

describe.runIf(adminUrl)("systemDatabase.dueSyncs", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let app: Connection;
  let system: SystemDatabase;
  // Connections by what their state makes them.
  const a: string[] = [];
  const named: Record<string, string> = {};

  const addConnection = async (
    ws: string,
    brandId: string,
    opts: {
      provider?: string;
      enabled?: boolean;
      state?: Partial<typeof syncState.$inferInsert>;
      /** Its logins, in priority order. By default, one that works. */
      logins?: { status?: "ok" | "reauth_required"; notBefore?: Date }[];
    } = {},
  ) => {
    const id = randomUUID();
    await app.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(connections).values({
        workspaceId: ws,
        id,
        brandId,
        provider: opts.provider ?? "google-ads",
        externalAccountId: id,
        name: "c",
        enabled: opts.enabled ?? true,
      });
      for (const [priority, login] of (opts.logins ?? [{}]).entries()) {
        const loginId = randomUUID();
        const provider = opts.provider ?? "google-ads";
        await tx.insert(logins).values({
          workspaceId: ws,
          id: loginId,
          provider,
          label: "l",
          identityKey: loginId,
          status: login.status ?? "ok",
        });
        await tx.insert(connectionLogins).values({
          workspaceId: ws,
          connectionId: id,
          loginId,
          provider,
          priority,
          notBefore: login.notBefore ?? null,
        });
      }
      if (opts.state) {
        await tx
          .insert(syncState)
          .values({ workspaceId: ws, connectionId: id, stream: "orders", ...opts.state });
      }
    });
    return id;
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_system_due", { jobs: true });
    app = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    const brandOf: Record<string, string> = {};
    for (const ws of [A, B]) {
      brandOf[ws] = randomUUID();
      await app.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandOf[ws] as string,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      });
    }
    const ca = brandOf[A] as string;
    const cb = brandOf[B] as string;
    // A: one never synced, then three synced 3, 2 and 1.5 hours ago.
    a.push(await addConnection(A, ca));
    for (const m of [180, 120, 90]) {
      a.push(await addConnection(A, ca, { state: { lastSuccessAt: minutesAgo(m) } }));
    }
    named.bStale = await addConnection(B, cb, { state: { lastSuccessAt: minutesAgo(100) } });
    named.fresh = await addConnection(B, cb, { state: { lastSuccessAt: minutesAgo(10) } });
    named.disabled = await addConnection(B, cb, { enabled: false });
    named.otherProvider = await addConnection(B, cb, { provider: "carrier-pigeon" });
    // ADR 0010: due only with a login that can serve it now.
    const hourAhead = new Date(Date.now() + 3_600_000);
    named.noLogin = await addConnection(B, cb, { logins: [] });
    named.reauth = await addConnection(B, cb, { logins: [{ status: "reauth_required" }] });
    named.linkWaiting = await addConnection(B, cb, { logins: [{ notBefore: hourAhead }] });
    // Synced before, so they don't change whose turn comes first below.
    const before = { lastSuccessAt: minutesAgo(100) };
    named.oneLoginLeft = await addConnection(B, cb, {
      logins: [{ status: "reauth_required" }, { notBefore: hourAhead }, {}],
      state: before,
    });
    named.linkWaited = await addConnection(B, cb, {
      logins: [{ notBefore: new Date(Date.now() - 60_000) }],
      state: before,
    });
    named.waiting = await addConnection(B, cb, {
      state: { status: "quota_exhausted", notBefore: new Date(Date.now() + 3_600_000) },
    });
    // One stream waiting on a quota, another not: still due for the one that isn't.
    named.partlyWaiting = await addConnection(B, cb, {
      state: { lastSuccessAt: minutesAgo(100) },
    });
    await app.tenant.withWorkspace(B, (tx) =>
      tx.insert(syncState).values({
        workspaceId: B,
        connectionId: named.partlyWaiting as string,
        stream: "refunds",
        lastSuccessAt: minutesAgo(100),
        status: "quota_exhausted",
        notBefore: new Date(Date.now() + 3_600_000),
      }),
    );
    named.backingOff = await addConnection(B, cb, {
      state: { status: "failing", consecutiveFailures: 5, updatedAt: minutesAgo(10) },
    });
    named.backedOff = await addConnection(B, cb, {
      state: { status: "failing", consecutiveFailures: 2, updatedAt: minutesAgo(10) },
    });
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await app?.close();
    await db?.drop();
  });

  const due = (perWorkspace = 10, limit = 100) =>
    system.dueSyncs({ providers: ["google-ads"], everyMinutes: 60, perWorkspace, limit });

  it("finds due connections in every workspace, and none that shouldn't be called", async () => {
    const found = (await due()).map((d) => d.connectionId);
    expect(new Set(found)).toEqual(
      new Set(
        [
          ...a,
          named.bStale,
          named.backedOff,
          named.partlyWaiting,
          named.oneLoginLeft,
          named.linkWaited,
        ].filter((x): x is string => !!x),
      ),
    );
  });

  it("takes turns between workspaces, most overdue first, up to the cap", async () => {
    const found = await due(2);
    // Each workspace's first turn, then each one's second.
    expect(found.map((d) => d.workspaceId)).toEqual([A, B, A, B]);
    expect(found[0]?.connectionId).toBe(a[0]); // never synced comes first
    expect(found[2]?.connectionId).toBe(a[1]); // then the longest ago
    expect(await due(1, 1)).toHaveLength(1);
  });

  it("names each workspace's slug, and leaves out workspaces it's told to skip", async () => {
    const found = await due(2);
    expect(found.find((d) => d.workspaceId === A)?.workspaceSlug).toBe(`w${A.slice(0, 8)}`);
    const skipping = await system.dueSyncs({
      providers: ["google-ads"],
      everyMinutes: 60,
      perWorkspace: 2,
      limit: 100,
      skipWorkspaces: [A],
    });
    expect(skipping.map((d) => d.workspaceId)).toEqual([B, B]);
  });

  it("gives a workspace its own number of turns, after everyone's earlier ones", async () => {
    const turns = (workspaceTurns: Record<string, number>, limit = 100) =>
      system.dueSyncs({
        providers: ["google-ads"],
        everyMinutes: 60,
        perWorkspace: 2,
        workspaceTurns,
        limit,
      });
    expect((await turns({ [A]: 3 })).map((d) => d.workspaceId)).toEqual([A, B, A, B, A]);
    // Its extra turn is the first to go when the pass is full.
    expect((await turns({ [A]: 3 }, 4)).map((d) => d.workspaceId)).toEqual([A, B, A, B]);
    expect((await turns({ [A]: 1 })).map((d) => d.workspaceId)).toEqual([A, B, B]);
  });

  it("finds nothing for providers the worker can't run", async () => {
    expect(
      await system.dueSyncs({ providers: [], everyMinutes: 60, perWorkspace: 5, limit: 5 }),
    ).toEqual([]);
  });

  it("passes over connections with a sync already queued", async () => {
    const boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    try {
      await boss.createQueue(jobs.syncConnection.name);
      await sendJob(
        boss,
        jobs.syncConnection,
        { workspaceId: A, connectionId: a[0] as string },
        { singletonKey: a[0] as string },
      );
      const found = (await due()).map((d) => d.connectionId);
      expect(found).not.toContain(a[0]);
      expect(found).toContain(a[1]);
    } finally {
      await boss.stop({ graceful: false, close: true });
    }
  });
});
