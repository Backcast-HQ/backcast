// Everything that deletes several of a person's sign-ins at once, beside a new password deleting the same
// ones in another order (ADR 0065): Postgres ends one of the two, and whoever it was is none the wiser.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashToken, newToken, systemDatabase, type SystemDatabase } from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const HOST = "app.example.com";

describe.runIf(adminUrl)("ending sign-ins that a new password is ending too", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let system: SystemDatabase;
  const [workspace, ada] = [randomUUID(), randomUUID()];
  let provider = "";

  beforeAll(async () => {
    db = await migratedDatabase("backcast_sign_in_deadlocks");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    system = systemDatabase(db.systemUrl, { max: 2 });
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'A', 'dead-a')", [
      workspace,
    ]);
    await admin.query("insert into users (id, email) values ($1, 'ada@customer.example')", [ada]);
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')",
      [workspace, ada],
    );
  }, 120_000);
  afterAll(async () => {
    await system?.close();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    await admin.query("delete from sessions");
    await admin.query("delete from sso_providers");
    provider = randomUUID();
    await admin.query(
      `insert into sso_providers (id, workspace_id, registered_by, entity_id, sso_url, certificate, default_role)
       values ($1, $2, 'test', 'idp', 'https://idp.example/sso', 'unused', 'member')`,
      [provider, workspace],
    );
    await admin.query(
      "insert into sso_domains (domain, workspace_id, provider_id) values ('customer.example', $1, $2)",
      [workspace, provider],
    );
  });

  /** A session through the provider; `ago` for one that ran out. Its token. */
  async function session(ago = false, parent: string | null = null): Promise<[string, string]> {
    const token = newToken();
    const { rows } = await admin.query<{ id: string }>(
      `insert into workspace_sessions
         (token_hash, workspace_id, user_id, host, provider_id, parent_id, created_at, expires_at)
       values ($1, $2, $3, $4, $5, $6, now() - interval '2 days',
         now() + case when $7 then interval '-1 day' else interval '1 day' end) returning id`,
      [hashToken(token), workspace, ada, HOST, provider, parent, ago],
    );
    return [token, rows[0]?.id ?? ""];
  }
  /** Ones on their way to a host that ran out: an identity provider's answers, or their own. */
  async function ranOut(answers: boolean, parent: string | null = null): Promise<string[]> {
    const ids = [];
    for (let i = 0; i < 2; i++) {
      const hash = hashToken(newToken());
      ids.push(hash);
      await admin.query(
        `insert into session_handoffs (token_hash, state_hash, workspace_id, user_id, sso_email,
           sso_answered_at, host, provider_id, parent_id, return_path, created_at, expires_at)
         values ($1, $1, $2, $3, $4, case when $4::text is null then null else now() - interval '1 hour' end,
           $5, $6, $7, '/', now() - interval '1 hour', now() - interval '59 minutes')`,
        [
          hash,
          workspace,
          answers ? null : ada,
          answers ? "ada@customer.example" : null,
          HOST,
          provider,
          parent,
        ],
      );
    }
    return ids;
  }

  /**
   * Runs `act` while something else holds the last row it deletes and then wants the first. That one
   * never looks for a deadlock, so Postgres ends `act`'s side of it.
   */
  async function against<T>(
    table: "workspace_sessions" | "session_handoffs",
    [first, last]: readonly [string, string],
    act: () => Promise<T>,
  ): Promise<T> {
    const key = table === "workspace_sessions" ? "id" : "token_hash";
    const other = new pg.Client({ connectionString: db.url });
    await other.connect();
    const before = await deadlocks();
    try {
      await other.query("set deadlock_timeout = '1h'");
      await other.query("begin");
      await other.query(`select 1 from ${table} where ${key} = $1 for update`, [last]);
      const acting = act();
      acting.catch(() => undefined);
      for (const until = Date.now() + 10_000; ;) {
        const { rowCount } = await admin.query(
          "select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
        );
        if (rowCount) break;
        if (Date.now() > until) throw new Error("it never waited");
        await new Promise((r) => setTimeout(r, 10));
      }
      await other.query(`delete from ${table} where ${key} = $1`, [first]);
      await other.query("commit");
      const done = await acting;
      // Or nothing here was tried.
      await expect.poll(deadlocks, { timeout: 10_000 }).toBeGreaterThan(before);
      return done;
    } finally {
      await other.end();
    }
  }
  const deadlocks = async () => {
    const { rows } = await admin.query<{ n: number }>(
      "select deadlocks::int as n from pg_stat_database where datname = current_database()",
    );
    return rows[0]?.n ?? 0;
  };
  const left = async () =>
    (await admin.query("select 1 from workspace_sessions where expires_at > now()")).rowCount;

  it("signs out", async () => {
    const [, parent] = await session();
    const [token, child] = await session(false, parent);
    const out = await against("workspace_sessions", [parent, child], () =>
      system.workspaceSessions.end(token),
    );
    expect(out).toEqual({ userId: ada });
    expect(await left()).toBe(0);
  });

  it("hands a sign-in on to another host, and starts it there", async () => {
    const [, held] = await session();
    const [one = "", two = ""] = await ranOut(false, held);
    const from = { userId: ada, workspaceId: workspace, host: "a.example.com", heldId: held };
    const state = newToken();
    const token = await against("session_handoffs", [one, two], () =>
      system.workspaceSessions.handOff(from, hashToken(state), "/x"),
    );
    expect(token).not.toBeNull();
    const old = [(await session(true))[1], (await session(true))[1]] as const;
    const at = { host: "a.example.com", workspaceId: workspace };
    const started = await against("workspace_sessions", old, () =>
      system.workspaceSessions.redeem(token ?? "", state, at, {
        client: { ip: null, userAgent: null },
        log: async () => false,
      }),
    );
    expect(started).toMatchObject({ userId: ada, returnPath: "/x" });
    expect(await left()).toBe(2);
  });

  it("takes an identity provider's answer", async () => {
    const [one = "", two = ""] = await ranOut(true);
    const id = `_${randomUUID().replaceAll("-", "")}00000000`;
    const stateHash = hashToken(newToken());
    const asked = { id, providerId: provider, workspaceId: workspace, stateHash, returnPath: "/" };
    await system.sso.ask(asked);
    const given = { requestId: id, email: "ada@customer.example" };
    const token = await against("session_handoffs", [one, two], () =>
      system.sso.answered({ id: provider, workspaceId: workspace }, given, HOST),
    );
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("changes a provider, which ends what it vouched for", async () => {
    const dir = mkdtempSync(join(tmpdir(), "backcast-deadlocks-"));
    let certificate = "";
    try {
      const [key, cert] = [join(dir, "key"), join(dir, "cert")];
      const args = ["req", "-x509", "-nodes", "-subj", "/CN=idp", "-newkey", "rsa:2048"];
      execFileSync("openssl", [...args, "-days", "30", "-keyout", key, "-out", cert], {
        stdio: "ignore",
      });
      certificate = readFileSync(cert, "utf8");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const both = [(await session())[1], (await session())[1]] as const;
    const changed = await against("workspace_sessions", both, () =>
      system.sso.register(
        "test",
        {
          workspaceId: workspace,
          providerId: provider,
          entityId: "https://idp.customer.example/metadata",
          ssoUrl: "https://idp.customer.example/sso",
          certificate,
          domains: ["customer.example"],
          defaultRole: "member",
        },
        null,
      ),
    );
    expect(changed).toEqual({ providerId: provider });
    expect(await left()).toBe(0);
  });

  it("removes a provider", async () => {
    const both = [(await session())[1], (await session())[1]] as const;
    const removed = await against("workspace_sessions", both, () =>
      system.sso.remove("test", { workspaceId: workspace, providerId: provider }, null),
    );
    expect(removed).toBe(true);
    expect(await left()).toBe(0);
  });
});
