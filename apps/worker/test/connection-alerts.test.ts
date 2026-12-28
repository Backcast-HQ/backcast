// Connection alerts in the worker: the check queues one email job per opted-in owner and admin,
// once per episode; without email it logs instead; each email re-checks its recipient, says what
// broke without the error itself, and retries only when the SMTP server surely took nothing.
import { randomUUID } from "node:crypto";
import { workspaceBaseUrl, type EmailMessage } from "@backcast/core/email";
import {
  brands,
  connect,
  connectionAlerts,
  connectionLogins,
  connections,
  logins,
  memberships,
  syncState,
  users,
  workspaces,
  type ConnectionAlertDetails,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkConnection,
  connectionAlertEmail,
  downFor,
  sendAlertEmail,
  sweepConnectionAlerts,
  type AlertEmailJob,
} from "../src/connection-alerts.ts";

const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const BASE = "https://backcast.example.com";

const alert: ConnectionAlertDetails = {
  alertId: "00000000-0000-4000-8000-0000000000a1",
  reason: "reauth",
  openedAt: new Date("2026-12-01T10:05:00Z"),
  closedAt: null,
  downSentAt: null,
  connectionId: "00000000-0000-4000-8000-0000000000c1",
  provider: "google-ads",
  connectionName: "Main account",
  brandId: "00000000-0000-4000-8000-0000000000b1",
  brandName: "Example Brand",
  workspaceName: "Example Agency",
  workspaceSlug: "example",
};

describe("connectionAlertEmail", () => {
  const make = (over: Partial<Parameters<typeof connectionAlertEmail>[0]> = {}) =>
    connectionAlertEmail({
      to: "owner@example.com",
      kind: "down",
      alert,
      platform: "Google Ads",
      workspace: `${BASE}/w/example`,
      now: new Date("2026-12-01T12:00:00Z"),
      ...over,
    });

  it("says what went down, why in a sentence, and links to the connection", () => {
    const m = make();
    expect(m.subject).toBe("Connection down: Google Ads for Example Brand");
    expect(m.html).toBeUndefined();
    expect(m.text).toContain('The Google Ads connection "Main account" for Example Brand');
    expect(m.text).toContain("needs someone to sign in again");
    expect(m.text).toContain("Down since 2026-12-01 10:05 UTC.");
    expect(m.text).toContain(
      `${BASE}/w/example/b/${alert.brandId}/connections#connection-${alert.connectionId}`,
    );
    expect(m.text).toContain(`${BASE}/w/example/settings/notifications`);
  });

  it("says how long a recovered connection was down", () => {
    const m = make({
      kind: "recovered",
      alert: { ...alert, closedAt: new Date("2026-12-01T15:30:00Z") },
    });
    expect(m.subject).toBe("Connection recovered: Google Ads for Example Brand");
    expect(m.text).toContain("is syncing again, after 5 hours down.");
  });

  it("keeps platform and people names to one line that can't carry a link", () => {
    const m = make({
      alert: {
        ...alert,
        connectionName: "Click evil.example/login now",
        brandName: "Brand\nSecond line",
      },
    });
    expect(m.text).not.toContain("evil.example");
    expect(m.subject).toBe("Connection down: Google Ads for Brand Second line");
  });

  it("words durations", () => {
    const at = new Date("2026-12-01T00:00:00Z");
    const later = (h: number) => new Date(at.getTime() + h * 3_600_000);
    expect(downFor(at, later(0.5))).toBe("under an hour");
    expect(downFor(at, later(1))).toBe("1 hour");
    expect(downFor(at, later(47))).toBe("47 hours");
    expect(downFor(at, later(72))).toBe("3 days");
  });
});

describe.runIf(adminUrl)("connection alerts in the worker", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const ws = randomUUID();
  const other = randomUUID();
  const connectionId = randomUUID();
  const owner = randomUUID();
  const member = randomUUID();
  const admin = randomUUID();
  const ids = { workspaceId: ws, connectionId };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_connection_alerts");
    conn = connect(db.appUrl, { max: 2 });
    for (const [id, email] of [
      [owner, "owner@example.com"],
      [member, "member@example.com"],
      [admin, "admin@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    const brandId = randomUUID();
    await conn.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "Agency", slug: "agency" });
      await tx.insert(memberships).values([
        { workspaceId: ws, userId: owner, role: "owner" },
        { workspaceId: ws, userId: member, role: "member" },
        { workspaceId: ws, userId: admin, role: "admin" },
      ]);
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brandId,
        name: "Brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      // Its only login needs signing in again: down.
      await tx.insert(connections).values({
        workspaceId: ws,
        id: connectionId,
        brandId,
        provider: "google-ads",
        externalAccountId: "123",
        name: "Ads account",
      });
      const loginId = randomUUID();
      await tx.insert(logins).values({
        workspaceId: ws,
        id: loginId,
        provider: "google-ads",
        label: "login",
        identityKey: "someone",
        status: "reauth_required",
      });
      await tx.insert(connectionLogins).values({
        workspaceId: ws,
        connectionId,
        loginId,
        provider: "google-ads",
        priority: 0,
      });
      await tx.insert(syncState).values({ workspaceId: ws, connectionId, stream: "campaigns" });
    });
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("queues one email per owner and admin, once per episode, and nothing when paused", async () => {
    const queued: AlertEmailJob[] = [];
    const deps = {
      db: conn,
      log: quiet,
      canSend: () => true,
      queue: async (job: AlertEmailJob) => {
        queued.push(job);
      },
    };
    expect(await checkConnection(deps, ids)).toBe(2);
    expect(queued).toEqual([
      { workspaceId: ws, alertId: expect.any(String), userId: admin, kind: "down" },
      { workspaceId: ws, alertId: expect.any(String), userId: owner, kind: "down" },
    ]);
    // Checked again (a later sync, the sweep): nothing more.
    expect(await checkConnection(deps, ids)).toBe(0);
    const pending = { pendingConnectionAlerts: async () => [ids] };
    expect(await sweepConnectionAlerts({ ...deps, system: pending })).toBe(0);

    // A sweep in another workspace's name finds nothing to send.
    expect(await checkConnection(deps, { workspaceId: other, connectionId })).toBe(0);

    // Paused: the episode closes without a word.
    await conn.tenant.withWorkspace(ws, (tx) =>
      tx.update(connections).set({ enabled: false }).where(eq(connections.id, connectionId)),
    );
    expect(await checkConnection(deps, ids)).toBe(0);
    expect(queued).toHaveLength(2);
    await conn.tenant.withWorkspace(ws, (tx) =>
      tx.update(connections).set({ enabled: true }).where(eq(connections.id, connectionId)),
    );
  });

  it("logs instead of emailing when email isn't set up, and never says the recipients", async () => {
    const lines: { msg: string; fields: Record<string, unknown> | undefined }[] = [];
    const log = {
      ...quiet,
      warn: (msg: string, fields?: Record<string, unknown>) => lines.push({ msg, fields }),
    };
    // The previous test's episode closed when paused; this opens a fresh one.
    const queued: AlertEmailJob[] = [];
    const deps = {
      db: conn,
      log,
      canSend: () => false,
      queue: async (job: AlertEmailJob) => {
        queued.push(job);
      },
    };
    expect(await checkConnection(deps, ids)).toBe(0);
    expect(queued).toEqual([]);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.msg).toContain("email isn't set up");
    expect(JSON.stringify(lines)).not.toContain("@example.com");
    // Logged once per episode, like an email.
    expect(await checkConnection(deps, ids)).toBe(0);
    expect(lines).toHaveLength(1);
  });

  it("sends an email to a current recipient, and skips anyone who no longer gets them", async () => {
    const queued: AlertEmailJob[] = [];
    await conn.tenant.withWorkspace(ws, (tx) =>
      tx.update(connections).set({ enabled: false }).where(eq(connections.id, connectionId)),
    );
    await checkConnection(
      { db: conn, log: quiet, canSend: () => true, queue: async () => {} },
      ids,
    );
    await conn.tenant.withWorkspace(ws, (tx) =>
      tx.update(connections).set({ enabled: true }).where(eq(connections.id, connectionId)),
    );
    await checkConnection(
      { db: conn, log: quiet, canSend: () => true, queue: async (j) => void queued.push(j) },
      ids,
    );
    const job = queued.find((j) => j.userId === owner);
    if (!job) throw new Error("expected a queued email");
    const sent: EmailMessage[] = [];
    const deps = {
      db: conn,
      log: quiet,
      canSend: () => true,
      mail: async (m: EmailMessage) => void sent.push(m),
      platform: () => "Google Ads",
      env: { BACKCAST_BASE_URL: BASE },
    };
    expect(await sendAlertEmail(deps, job)).toBe("sent");
    expect(sent.map((m) => [m.to, m.subject])).toEqual([
      ["owner@example.com", "Connection down: Google Ads for Brand"],
    ]);
    expect(await sendAlertEmail(deps, { ...job, userId: member })).toBe("skipped");
    expect(await sendAlertEmail(deps, { ...job, alertId: randomUUID() })).toBe("skipped");
    // Another workspace's name opens nothing.
    expect(await sendAlertEmail(deps, { ...job, workspaceId: other })).toBe("skipped");
    // The same email again (its job queued twice, or retried after it went): nothing.
    expect(await sendAlertEmail(deps, job)).toBe("skipped");
    expect(sent).toHaveLength(1);

    // Refused before DATA: thrown, so the job retries, and the retry sends it.
    const retry = { ...job, kind: "recovered" as const };
    const refused = Object.assign(new Error("no"), { command: "CONN" });
    await expect(
      sendAlertEmail({ ...deps, mail: async () => Promise.reject(refused) }, retry),
    ).rejects.toBe(refused);
    // On the workspace's custom domain (ADR 0063) when it has one.
    const originFor = async (id: string) => (id === ws ? "https://reports.agency.example" : null);
    expect(await sendAlertEmail({ ...deps, originFor }, retry)).toBe("sent");
    expect(sent).toHaveLength(2);
    expect(sent[0]?.text).toContain(`${BASE}/w/`);
    expect(sent[1]?.text).toContain("https://reports.agency.example/b/");
    expect(sent[1]?.text).not.toContain(BASE);
  });

  it("doesn't retry an email that may have arrived", async () => {
    const job: AlertEmailJob = {
      workspaceId: ws,
      alertId: await conn.tenant.withWorkspace(ws, async (tx) => {
        const [row] = await tx.select({ id: connectionAlerts.id }).from(connectionAlerts).limit(1);
        if (!row) throw new Error("expected an episode");
        return row.id;
      }),
      userId: admin,
      kind: "down",
    };
    const deps = {
      db: conn,
      log: quiet,
      canSend: () => true,
      platform: () => "Google Ads",
      env: { BACKCAST_BASE_URL: BASE },
    };
    const lost = Object.assign(new Error("gone"), { command: "DATA" });
    expect(await sendAlertEmail({ ...deps, mail: async () => Promise.reject(lost) }, job)).toBe(
      "skipped",
    );
    // Recorded, so a second job for it sends nothing.
    const sent: EmailMessage[] = [];
    expect(await sendAlertEmail({ ...deps, mail: async (m) => void sent.push(m) }, job)).toBe(
      "skipped",
    );
    expect(sent).toEqual([]);
  });
  it('skips a "down" whose episode closed before it was marked, since no "recovered" follows', async () => {
    const alertId = randomUUID();
    await conn.tenant.withWorkspace(ws, (tx) =>
      tx.insert(connectionAlerts).values({
        workspaceId: ws,
        id: alertId,
        connectionId,
        reason: "failing",
        openedAt: new Date("2026-12-01T10:00:00Z"),
        closedAt: new Date("2026-12-01T10:01:00Z"),
        closedAs: "recovered",
      }),
    );
    const sent: EmailMessage[] = [];
    const deps = {
      db: conn,
      log: quiet,
      canSend: () => true,
      mail: async (m: EmailMessage) => void sent.push(m),
      platform: () => "Google Ads",
      env: { BACKCAST_BASE_URL: BASE },
    };
    const job: AlertEmailJob = { workspaceId: ws, alertId, userId: owner, kind: "down" };
    expect(await sendAlertEmail(deps, job)).toBe("skipped");
    expect(sent).toEqual([]);
  });

  it('holds a "down" until its open episode is marked, so a "recovered" can follow', async () => {
    const id = randomUUID();
    const alertId = randomUUID();
    await conn.tenant.withWorkspace(ws, async (tx) => {
      const [c] = await tx.select().from(connections).where(eq(connections.id, connectionId));
      if (!c) throw new Error("expected the connection");
      await tx.insert(connections).values({ ...c, id, externalAccountId: "456" });
      await tx.insert(connectionAlerts).values({
        workspaceId: ws,
        id: alertId,
        connectionId: id,
        reason: "failing",
        openedAt: new Date("2026-12-01T10:00:00Z"),
      });
    });
    const sent: EmailMessage[] = [];
    const deps = {
      db: conn,
      log: quiet,
      canSend: () => true,
      mail: async (m: EmailMessage) => void sent.push(m),
      platform: () => "Google Ads",
      env: { BACKCAST_BASE_URL: BASE },
    };
    const job: AlertEmailJob = { workspaceId: ws, alertId, userId: owner, kind: "down" };
    await expect(sendAlertEmail(deps, job)).rejects.toThrow("not marked yet");
    expect(sent).toEqual([]);
    await conn.tenant.withWorkspace(ws, (tx) =>
      tx
        .update(connectionAlerts)
        .set({ downSentAt: new Date() })
        .where(eq(connectionAlerts.id, alertId)),
    );
    expect(await sendAlertEmail(deps, job)).toBe("sent");
    expect(sent).toHaveLength(1);
  });

  it("sends nothing about a connection someone removed", async () => {
    const id = randomUUID();
    const alertId = randomUUID();
    await conn.tenant.withWorkspace(ws, async (tx) => {
      const [c] = await tx.select().from(connections).where(eq(connections.id, connectionId));
      if (!c) throw new Error("expected the connection");
      await tx.insert(connections).values({
        ...c,
        id,
        externalAccountId: "789",
        enabled: false,
        inReports: false,
        removedAt: new Date(),
      });
      await tx.insert(connectionAlerts).values({
        workspaceId: ws,
        id: alertId,
        connectionId: id,
        reason: "failing",
        openedAt: new Date("2026-12-01T10:00:00Z"),
        downSentAt: new Date("2026-12-01T10:00:00Z"),
      });
    });
    const sent: EmailMessage[] = [];
    const deps = {
      db: conn,
      log: quiet,
      canSend: () => true,
      mail: async (m: EmailMessage) => void sent.push(m),
      platform: () => "Google Ads",
      env: { BACKCAST_BASE_URL: BASE },
    };
    const job: AlertEmailJob = { workspaceId: ws, alertId, userId: owner, kind: "down" };
    expect(await sendAlertEmail(deps, job)).toBe("skipped");
    expect(sent).toEqual([]);
  });
});

describe("workspaceBaseUrl", () => {
  it("links to the workspace's path, or its own host with workspace subdomains", () => {
    expect(workspaceBaseUrl({ BACKCAST_BASE_URL: BASE }, "acme")).toBe(`${BASE}/w/acme`);
    expect(
      workspaceBaseUrl(
        { BACKCAST_BASE_URL: "https://app.example.com", BACKCAST_WORKSPACE_DOMAIN: "example.com" },
        "acme",
      ),
    ).toBe("https://acme.example.com");
    expect(
      workspaceBaseUrl(
        {
          BACKCAST_BASE_URL: "http://app.backcast.test:3461/",
          BACKCAST_WORKSPACE_DOMAIN: ".backcast.test.",
        },
        "acme",
      ),
    ).toBe("http://acme.backcast.test:3461");
    expect(workspaceBaseUrl({}, "acme")).toBeNull();
  });
});
