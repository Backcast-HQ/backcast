// The workspace.purge job (ADR 0039): removes a workspace whose deletion has come, its warehouse
// rows, data keys and credentials included, and the accounts left in no workspace, while another
// workspace keeps every row; does nothing before its time; finishes on the next run when cut off;
// and the sweep emails each request's owners once and sends the due purges.
import { randomBytes, randomUUID } from "node:crypto";
import {
  adCampaigns,
  brands,
  connect,
  connections,
  createApiKey,
  createConnectionPurgeQueue,
  effortLinks,
  efforts,
  deleteWorkspace,
  envMasterKeyring,
  memberships,
  rawRecords,
  jobQueue,
  saveLogin,
  sendConnectionPurge,
  systemDatabase,
  users,
  Vault,
  workspaces,
  type Connection,
  type DeletionNotice,
  type ScopedTx,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import type { EmailMessage } from "@backcast/core/email";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { purgeWorkspace, scheduledEmail, sweepWorkspaceDeletions } from "../src/workspace-purge.ts";

const quiet = { info: () => {}, warn: () => {}, error: () => {} };

const notice = (over: Partial<DeletionNotice> = {}): DeletionNotice => ({
  workspaceId: randomUUID(),
  workspaceName: "Acme",
  workspaceSlug: "acme",
  requestedAt: new Date("2026-12-13T10:00:00Z"),
  origin: "owner",
  deleteAfter: new Date("2026-12-20T10:00:00Z"),
  requestedBy: { name: "Olga", email: "olga@example.com" },
  owners: [
    { name: "Olga", email: "olga@example.com" },
    { name: null, email: "pat@example.com" },
  ],
  ...over,
});

describe("scheduledEmail", () => {
  it("says who asked, when, and where to cancel", () => {
    const mail = scheduledEmail(notice(), "pat@example.com", "https://b.example/w/acme/settings");
    expect(mail.to).toBe("pat@example.com");
    expect(mail.subject).toBe('"Acme" will be deleted on December 20, 2026 at 10:00 AM UTC');
    expect(mail.text).toContain("Olga asked to delete");
    expect(mail.text).toContain("https://b.example/w/acme/settings");
    const host = scheduledEmail(notice({ origin: "host", requestedBy: null }), "p@x.example", null);
    expect(host.text).toContain("The service hosting it asked");
  });

  it("can't be made to carry a link in the workspace's name", () => {
    const mail = scheduledEmail(
      notice({ workspaceName: "evil.example/login" }),
      "p@x.example",
      null,
    );
    expect(mail.subject).not.toContain("evil.example");
  });
});

describe("sweepWorkspaceDeletions", () => {
  it("emails each request's owners once, sends due purges, and logs late ones", async () => {
    const now = new Date("2026-12-20T12:00:00Z");
    const fresh = notice();
    const claimed = notice();
    const due = [
      { workspaceId: randomUUID(), deleteAfter: new Date("2026-12-18T00:00:00Z") },
      { workspaceId: randomUUID(), deleteAfter: new Date("2026-12-20T11:00:00Z") },
    ];
    const mails: EmailMessage[] = [];
    const sent: unknown[] = [];
    const errors: unknown[] = [];
    const result = await sweepWorkspaceDeletions({
      system: {
        workspaceDeletions: {
          unannounced: async () => [fresh, claimed],
          // Another worker claimed the second one first.
          markAnnounced: async (id) => id === fresh.workspaceId,
          due: async () => due,
          start: async () => false,
          finish: async () => null,
          schedule: async () => ({ status: "missing" }),
          cancel: async () => false,
        },
      },
      log: { ...quiet, error: (_msg, fields) => errors.push(fields) },
      canSend: () => true,
      mail: async (m) => {
        mails.push(m);
      },
      send: async (ids) => sent.push(ids),
      env: { BACKCAST_BASE_URL: "https://b.example" },
      now: () => now,
    });
    expect(result).toEqual({ announced: 1, sent: 2 });
    expect(mails.map((m) => m.to)).toEqual(["olga@example.com", "pat@example.com"]);
    expect(mails[0]?.text).toContain("https://b.example/w/acme/settings");
    expect(sent).toEqual(due.map((d) => ({ workspaceId: d.workspaceId })));
    expect(errors).toEqual([{ workspaces: [due[0]?.workspaceId] }]);
  });
});

describe.runIf(adminUrl)("purgeWorkspace", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  let admin: pg.Client;
  let hostPool: pg.Pool;
  let vault: Vault;
  let boss: PgBoss;
  const A = randomUUID();
  const B = randomUUID();
  const people = { onlyA: randomUUID(), both: randomUUID(), onlyB: randomUUID() };
  const mails: EmailMessage[] = [];
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) =>
    conn.tenant.withWorkspace(ws, fn);
  const deps = () => ({
    db: conn,
    system,
    log: quiet,
    canSend: () => true,
    mail: async (m: EmailMessage) => {
      mails.push(m);
    },
  });

  /** Rows of a workspace in each table that matters, read as the superuser. */
  const left = async (ws: string) => {
    const count = async (table: string) =>
      Number(
        (
          await admin.query<{ n: string }>(
            `select count(*) as n from ${table} where ${table === "workspaces" ? "id" : "workspace_id"} = $1`,
            [ws],
          )
        ).rows[0]?.n,
      );
    return {
      workspace: await count("workspaces"),
      keys: await count("workspace_keys"),
      credentials: await count("login_credentials"),
      logins: await count("logins"),
      connections: await count("connections"),
      raw: await count("raw.records"),
      campaigns: await count("wh.ad_campaigns"),
      brands: await count("brands"),
      memberships: await count("memberships"),
      efforts: await count("efforts"),
      apiKeys: await count("api_keys"),
    };
  };
  const userIds = async () =>
    (await admin.query<{ id: string }>("select id from users order by id")).rows.map((r) => r.id);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_workspace_purge", { jobs: true });
    conn = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    hostPool = new pg.Pool({ connectionString: db.systemUrl, max: 1 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    for (const [id, email] of [
      [people.onlyA, "only-a@example.com"],
      [people.both, "both@example.com"],
      [people.onlyB, "only-b@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, members] of [
      [
        A,
        [
          [people.onlyA, "owner"],
          [people.both, "member"],
        ],
      ],
      [
        B,
        [
          [people.onlyB, "owner"],
          [people.both, "admin"],
        ],
      ],
    ] as const) {
      const brandId = randomUUID();
      await inWs(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `wsp-${ws.slice(0, 8)}` });
        for (const [userId, role] of members) {
          await tx.insert(memberships).values({ workspaceId: ws, userId, role });
        }
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await saveLogin(tx, vault, ws, {
          provider: "meta-ads",
          label: "Ads login",
          identityKey: `id-${ws}`,
          stored: { credentials: { accessToken: "token" }, expiresAt: null },
        });
        await tx.execute(
          sql`select ensure_month_partitions('raw.records'::regclass, '2026-10-01'::date, '2026-12-01'::date)`,
        );
        for (const n of [1, 2]) {
          const id = randomUUID();
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId,
            provider: "meta-ads",
            externalAccountId: `act_${n}`,
            name: "Ads",
          });
          for (const date of ["2026-10-05", "2026-11-05", "2026-12-05"]) {
            await tx.insert(rawRecords).values({
              workspaceId: ws,
              connectionId: id,
              stream: "campaign_performance_daily",
              date,
              rowKey: '["1"]',
              payload: {},
              runId: randomUUID(),
            });
          }
          await tx
            .insert(adCampaigns)
            .values({ workspaceId: ws, connectionId: id, campaignId: "1", name: "c" });
          // An effort linked to the campaign: the link goes with its connection, and the effort
          // with the workspace.
          const effortId = randomUUID();
          await tx.insert(efforts).values({
            workspaceId: ws,
            id: effortId,
            brandId,
            name: "Campaign",
            channel: "paid_social",
            origin: "discovered",
          });
          await tx.insert(effortLinks).values({
            workspaceId: ws,
            brandId,
            connectionId: id,
            objectType: "ad_campaign",
            externalId: "1",
            effortId,
          });
        }
        await createApiKey(tx, ws, { name: "key", brandId: null });
      });
    }
    // A queued job for each workspace.
    boss = jobQueue(db.appUrl);
    boss.on("error", () => {});
    await boss.start();
    await createConnectionPurgeQueue(boss);
    for (const ws of [A, B]) {
      await sendConnectionPurge(boss, { workspaceId: ws, connectionId: randomUUID() });
    }
  }, 120_000);

  afterAll(async () => {
    await boss?.stop({ graceful: false, close: true });
    await conn?.close();
    await system?.close();
    await hostPool?.end();
    await admin?.end();
    await db?.drop();
  });

  it("does nothing before the workspace's time", async () => {
    await deleteWorkspace(drizzle(hostPool), A);
    expect(await purgeWorkspace(deps(), A)).toEqual({ outcome: "skipped" });
    expect(await purgeWorkspace(deps(), B)).toEqual({ outcome: "skipped" });
    expect((await left(A)).workspace).toBe(1);
    expect((await left(A)).keys).toBe(1);
  });

  it("shreds the keys first, and finishes on the next run when cut off", async () => {
    await deleteWorkspace(drizzle(hostPool), A, { immediately: true });
    const stopped = new AbortController();
    stopped.abort();
    await expect(purgeWorkspace(deps(), A, stopped.signal)).rejects.toThrow();
    const midway = await left(A);
    expect(midway.keys).toBe(0);
    expect(midway.credentials).toBe(0);
    expect(midway.workspace).toBe(1);
    expect(midway.raw).toBe(6);
  });

  it("removes the workspace, its warehouse rows and credentials, and leaves the other alone", async () => {
    const beforeB = await left(B);
    const result = await purgeWorkspace(deps(), A);
    expect(result).toEqual({ outcome: "purged", connections: 2, rows: 8, accountsDeleted: 1 });
    expect(await left(A)).toEqual({
      workspace: 0,
      keys: 0,
      credentials: 0,
      logins: 0,
      connections: 0,
      raw: 0,
      campaigns: 0,
      brands: 0,
      memberships: 0,
      efforts: 0,
      apiKeys: 0,
    });
    expect(await left(B)).toEqual(beforeB);
    expect(beforeB).toMatchObject({
      keys: 1,
      credentials: 1,
      raw: 6,
      campaigns: 2,
      efforts: 2,
      apiKeys: 1,
    });
    // The account that belonged only to A goes; one also in B stays.
    expect(await userIds()).toEqual([people.both, people.onlyB].sort());
    // A's queued job goes; B's stays.
    const { rows: jobs } = await admin.query<{ ws: string }>(
      "select data->>'workspaceId' as ws from pgboss.job where name = 'connection.purge'",
    );
    expect(jobs.map((j) => j.ws)).toEqual([B]);
    // The tombstone: when, and who asked, nothing else.
    const { rows: tomb } = await admin.query(
      "select origin, purged_at is not null as purged from workspace_deletions where workspace_id = $1",
      [A],
    );
    expect(tomb).toEqual([{ origin: "host", purged: true }]);
    // Only A's owner hears it's done.
    expect(mails.map((m) => [m.to, m.subject])).toEqual([
      ["only-a@example.com", '"w" has been deleted'],
    ]);
    // Again: nothing left to do, and a host's call says it's gone.
    expect(await purgeWorkspace(deps(), A)).toEqual({ outcome: "skipped" });
    expect(await deleteWorkspace(drizzle(hostPool), A)).toEqual({ status: "gone" });
  });

  it("leaves B's data readable with B's key", async () => {
    const opened = await inWs(B, async (tx) => {
      const { rows } = await tx.execute<{ sealed: string; login_id: string }>(
        sql`select sealed, login_id from login_credentials`,
      );
      const row = rows[0];
      if (!row) return null;
      return (await vault.decrypt(tx, row.sealed, `login:${row.login_id}:credentials`)).reveal();
    });
    expect(opened).toBe(JSON.stringify({ accessToken: "token" }));
  });
});
