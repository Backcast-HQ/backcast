// Connection alerts: an episode opens when a connection goes down and closes when it heals or is
// paused; each email is claimed once per episode; only opted-in owners and admins receive them;
// and no workspace sees or changes another's.
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  alertRecipient,
  brands,
  checkConnectionAlert,
  alertRecipients,
  markConnectionAlertSent,
  recordAlertEmail,
  connect,
  connectionAlertDetails,
  connectionAlerts,
  connectionAlertsOn,
  connectionDown,
  connectionLogins,
  connections,
  logins,
  memberships,
  setConnectionAlerts,
  syncState,
  systemDatabase,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe("connectionDown", () => {
  const ok = { status: "ok", consecutiveFailures: 0 };
  const live = { enabled: true, logins: { linked: 1, ok: 1 }, streams: [ok] };

  it("is null for a healthy connection, a paused one, one never connected, and one waiting out a quota", () => {
    expect(connectionDown(live)).toBeNull();
    expect(connectionDown({ ...live, enabled: false, logins: { linked: 1, ok: 0 } })).toBeNull();
    expect(connectionDown({ ...live, logins: { linked: 0, ok: 0 } })).toBeNull();
    expect(
      connectionDown({ ...live, streams: [{ status: "quota_exhausted", consecutiveFailures: 0 }] }),
    ).toBeNull();
  });

  it("needs a sign-in when no login works or a stream says so", () => {
    expect(connectionDown({ ...live, logins: { linked: 2, ok: 0 } })).toBe("reauth");
    expect(
      connectionDown({
        ...live,
        streams: [ok, { status: "reauth_required", consecutiveFailures: 1 }],
      }),
    ).toBe("reauth");
  });

  it("is failing only after two failed syncs in a row, so one hiccup sends nothing", () => {
    const failing = (n: number) => ({
      ...live,
      streams: [ok, { status: "failing", consecutiveFailures: n }],
    });
    expect(connectionDown(failing(1))).toBeNull();
    expect(connectionDown(failing(2))).toBe("failing");
  });
});

describe.runIf(adminUrl)("connection alerts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  const A = randomUUID();
  const B = randomUUID();
  const brandA = randomUUID();
  const connA = randomUUID();
  const connB = randomUUID();
  const loginA = randomUUID();
  const people = {
    owner: randomUUID(),
    admin: randomUUID(),
    muted: randomUUID(),
    member: randomUUID(),
    ownerB: randomUUID(),
  };
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_connection_alerts");
    conn = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    for (const [id, email] of [
      [people.owner, "owner@example.com"],
      [people.admin, "admin@example.com"],
      [people.muted, "muted@example.com"],
      [people.member, "member@example.com"],
      [people.ownerB, "owner-b@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, brand, connection, members] of [
      [
        A,
        brandA,
        connA,
        [
          [people.owner, "owner"],
          [people.admin, "admin"],
          [people.muted, "admin"],
          [people.member, "member"],
        ],
      ],
      [B, randomUUID(), connB, [[people.ownerB, "owner"]]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: "Agency", slug: `ws-${ws.slice(0, 8)}` });
        for (const [userId, role] of members) {
          await tx.insert(memberships).values({ workspaceId: ws, userId, role });
        }
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "Brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: connection,
          brandId: brand,
          provider: "google-ads",
          externalAccountId: "123",
          name: "Ads account",
        });
        await tx.insert(syncState).values({
          workspaceId: ws,
          connectionId: connection,
          stream: "campaign_performance_daily",
        });
      });
    }
    await inA(async (tx) => {
      await tx.insert(logins).values({
        workspaceId: A,
        id: loginA,
        provider: "google-ads",
        label: "login",
        identityKey: "someone",
      });
      await tx.insert(connectionLogins).values({
        workspaceId: A,
        connectionId: connA,
        loginId: loginA,
        provider: "google-ads",
        priority: 0,
      });
      await setConnectionAlerts(tx, people.muted, false);
    });
  });

  afterAll(async () => {
    await conn?.close();
    await system?.close();
    await db?.drop();
  });

  const stream = (status: "ok" | "failing" | "reauth_required", consecutiveFailures = 0) =>
    inA((tx) =>
      tx
        .update(syncState)
        .set({ status, consecutiveFailures })
        .where(eq(syncState.connectionId, connA)),
    );
  const check = (now = new Date()) => inA((tx) => checkConnectionAlert(tx, A, connA, now));
  const first = <T>(list: T[]): T => {
    const [item] = list;
    if (item === undefined) throw new Error("expected an email due");
    return item;
  };
  const episodes = () =>
    inA((tx) => tx.select().from(connectionAlerts).where(eq(connectionAlerts.connectionId, connA)));

  beforeEach(async () => {
    await inA(async (tx) => {
      await tx.delete(connectionAlerts);
      await tx.update(connections).set({ enabled: true }).where(eq(connections.id, connA));
    });
    await stream("ok");
  });

  it("opens one episode when a connection goes down, and emails it once", async () => {
    expect(await check()).toEqual([]);
    await stream("failing", 2);
    const due = first(await check());
    expect(due).toMatchObject({ kind: "down" });
    // Checked again before it's claimed: still due, still one episode.
    expect(await check()).toEqual([due]);
    expect(await episodes()).toHaveLength(1);

    const to = await inA((tx) => alertRecipients(tx));
    expect(to.map((r) => r.email)).toEqual(["admin@example.com", "owner@example.com"]);
    expect(await inA((tx) => markConnectionAlertSent(tx, due))).toBe(true);
    // Marked once: a second mark and later checks queue nothing more.
    expect(await inA((tx) => markConnectionAlertSent(tx, due))).toBe(false);
    expect(await check()).toEqual([]);

    // Each person's email is recorded once, however often their job runs.
    const email = {
      workspaceId: A,
      alertId: due.alertId,
      kind: "down" as const,
      userId: people.owner,
    };
    expect(await inA((tx) => recordAlertEmail(tx, email))).toBe(true);
    expect(await inA((tx) => recordAlertEmail(tx, email))).toBe(false);
    expect(await inA((tx) => recordAlertEmail(tx, { ...email, kind: "recovered" }))).toBe(true);
  });

  it("emails a recovery once, only after the down email went out", async () => {
    await stream("reauth_required");
    const down = first(await check(new Date("2026-12-01T10:00:00Z")));
    await inA((tx) => markConnectionAlertSent(tx, down));
    await stream("ok");
    const recovered = first(await check(new Date("2026-12-01T15:00:00Z")));
    expect(recovered).toEqual({ alertId: down.alertId, kind: "recovered" });
    const details = await inA((tx) => connectionAlertDetails(tx, down.alertId));
    expect(details).toMatchObject({
      reason: "reauth",
      provider: "google-ads",
      connectionName: "Ads account",
      brandId: brandA,
      closedAt: new Date("2026-12-01T15:00:00Z"),
    });
    expect(await inA((tx) => markConnectionAlertSent(tx, recovered))).toBe(true);
    expect(await check()).toEqual([]);

    // Down and back before its email went: nothing to say about the recovery either.
    await stream("failing", 3);
    await check();
    await stream("ok");
    expect(await check()).toEqual([]);
  });

  it("closes without a recovery when its last login is unlinked", async () => {
    await inA((tx) => tx.update(logins).set({ status: "reauth_required" }));
    const due = first(await check());
    await inA((tx) => markConnectionAlertSent(tx, due));
    const links = await inA((tx) => tx.delete(connectionLogins).returning());
    try {
      expect(await check()).toEqual([]);
      expect(await episodes()).toMatchObject([{ closedAs: "stopped" }]);
    } finally {
      await inA((tx) => tx.insert(connectionLogins).values(links));
      await inA((tx) => tx.update(logins).set({ status: "ok" }));
    }
  });

  it("closes a paused connection's episode without an email", async () => {
    await stream("failing", 2);
    const due = first(await check());
    await inA((tx) => markConnectionAlertSent(tx, due));
    await inA((tx) =>
      tx.update(connections).set({ enabled: false }).where(eq(connections.id, connA)),
    );
    expect(await check()).toEqual([]);
    expect(await episodes()).toMatchObject([{ closedAs: "stopped" }]);
  });

  it("counts a connection with no working login as needing a sign-in", async () => {
    await inA((tx) => tx.update(logins).set({ status: "reauth_required" }));
    try {
      expect(await check()).toMatchObject([{ kind: "down" }]);
      expect(await episodes()).toMatchObject([{ reason: "reauth" }]);
    } finally {
      await inA((tx) => tx.update(logins).set({ status: "ok" }));
    }
  });

  it("lets each member turn their own alerts off, and checks again at send time", async () => {
    expect(await inA((tx) => alertRecipient(tx, people.owner))).toBe("owner@example.com");
    expect(await inA((tx) => alertRecipient(tx, people.muted))).toBeNull();
    expect(await inA((tx) => alertRecipient(tx, people.member))).toBeNull();
    expect(await inA((tx) => connectionAlertsOn(tx, people.muted))).toBe(false);
    await inA((tx) => setConnectionAlerts(tx, people.owner, false));
    expect(await inA((tx) => alertRecipient(tx, people.owner))).toBeNull();
    await inA((tx) => setConnectionAlerts(tx, people.owner, true));
    expect(await inA((tx) => connectionAlertsOn(tx, people.owner))).toBe(true);
  });

  it("lists connections with work left for the sweep, in every workspace", async () => {
    expect(await system.pendingConnectionAlerts(10)).toEqual([]);
    // Its only login died while another connection synced: no sync of its own will find it.
    await inA((tx) => tx.update(logins).set({ status: "reauth_required" }));
    try {
      expect(await system.pendingConnectionAlerts(10)).toEqual([
        { workspaceId: A, connectionId: connA },
      ]);
      await check();
      // Its episode is open now, so it's listed once, for the open episode.
      expect(await system.pendingConnectionAlerts(10)).toEqual([
        { workspaceId: A, connectionId: connA },
      ]);
    } finally {
      await inA((tx) => tx.update(logins).set({ status: "ok" }));
    }
  });

  describe("tenant isolation", () => {
    it("never shows, checks or changes another workspace's alerts or members", async () => {
      await stream("failing", 2);
      const due = first(await check());
      await conn.tenant.withWorkspace(B, async (tx) => {
        expect(await tx.select().from(connectionAlerts)).toEqual([]);
        expect(await checkConnectionAlert(tx, B, connA)).toEqual([]);
        expect(await markConnectionAlertSent(tx, due)).toBe(false);
        expect(await alertRecipients(tx)).toEqual([
          { userId: people.ownerB, email: "owner-b@example.com" },
        ]);
        expect(await connectionAlertDetails(tx, due.alertId)).toBeNull();
        expect(await alertRecipient(tx, people.owner)).toBeNull();
        expect(await setConnectionAlerts(tx, people.owner, false)).toBe(false);
        expect(await connectionAlertsOn(tx, people.owner)).toBeNull();
      });
      // B can't record an email against A's episode.
      await expect(
        conn.tenant.withWorkspace(B, (tx) =>
          recordAlertEmail(tx, {
            workspaceId: B,
            alertId: due.alertId,
            kind: "down",
            userId: people.ownerB,
          }),
        ),
      ).rejects.toThrow();
      // Untouched by B.
      expect(await inA((tx) => alertRecipient(tx, people.owner))).toBe("owner@example.com");
      expect(await check()).toEqual([due]);
      // B can't open an episode on A's connection either.
      await expect(
        conn.tenant.withWorkspace(B, (tx) =>
          tx.insert(connectionAlerts).values({
            workspaceId: A,
            id: randomUUID(),
            connectionId: connA,
            reason: "failing",
          }),
        ),
      ).rejects.toThrow();
      const open = await inA((tx) =>
        tx
          .select()
          .from(connectionAlerts)
          .where(and(eq(connectionAlerts.connectionId, connA))),
      );
      expect(open).toHaveLength(1);
    });
  });
});
