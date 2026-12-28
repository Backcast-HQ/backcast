// Ending every sign-in a person has, and an address's owner taking an account over (ADR 0065): what
// goes, in every workspace, what stays, and nobody else's. Against Postgres, as backcast_system.
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  endSignIns,
  leftBehind,
  loadMigrations,
  lockAccount,
  startWorkspaceSession,
  takeOver,
  type AccountLog,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const QUIET: AccountLog = { on: new Set(), client: { ip: null, userAgent: null } };
const HEX = (c: string) => c.repeat(64);

describe.runIf(adminUrl)("taking an account over", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let pool: pg.Pool;
  const [A, B] = [randomUUID(), randomUUID()];
  const [ada, bo] = [randomUUID(), randomUUID()];
  const provider = randomUUID();

  const count = async (table: string, where = "true") =>
    (await admin.query(`select 1 from ${table} where ${where}`)).rowCount;
  const run = <T>(fn: (tx: ScopedTx) => Promise<T>) => drizzle(pool).transaction(fn);
  const signIn = async (user: string) =>
    (
      await admin.query<{ id: string }>(
        `insert into sessions (user_id, token, expires_at)
         values ($1, $2, now() + interval '7 days') returning id`,
        [user, randomUUID()],
      )
    ).rows[0]?.id ?? "";
  const claim = (keep: string[] = [], log = QUIET) =>
    run(async (tx) => {
      const account = await lockAccount(tx, { email: "Ada@Example.com" });
      if (!account) throw new Error("no account");
      return takeOver(tx, account, new Set(keep), log);
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_account_ways");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    pool = new pg.Pool({ connectionString: db.systemUrl, max: 4 });
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.end();
    await db?.drop();
  });

  /** One full sign-in with a domain's session from it, a provider's session, and a handoff, for `user` in A. */
  async function everyKind(user: string): Promise<string> {
    const signInId = await signIn(user);
    const at = { userId: user, workspaceId: A };
    await run((tx) => startWorkspaceSession(tx, { ...at, host: "reports.a.example", signInId }));
    await run((tx) =>
      startWorkspaceSession(tx, { ...at, host: "app.example.com", providerId: provider }),
    );
    await admin.query(
      `insert into session_handoffs
         (token_hash, state_hash, workspace_id, user_id, host, sign_in_id, return_path, expires_at)
       values ($1, $2, $3, $4, 'h.example', $5, '/', now() + interval '1 minute')`,
      [randomUUID().replaceAll("-", "").repeat(2), HEX("a"), A, user, signInId],
    );
    return signInId;
  }

  beforeEach(async () => {
    await admin.query("delete from workspaces");
    await admin.query("delete from users");
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'aw-a'), ($2, 'B', 'aw-b')",
      [A, B],
    );
    await admin.query(
      "insert into users (id, email, name) values ($1, 'ada@example.com', 'Ada'), ($2, 'bo@example.com', '')",
      [ada, bo],
    );
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $3, 'admin'), ($2, $3, 'owner'), ($1, $4, 'owner')`,
      [A, B, ada, bo],
    );
    await admin.query(
      `insert into sso_providers (id, workspace_id, registered_by, entity_id, sso_url, certificate, default_role)
       values ($1, $2, 'test', 'idp', 'https://idp.example/sso', 'pem', 'member')`,
      [provider, A],
    );
    for (const [user, tag] of [
      [ada, "a"],
      [bo, "b"],
    ] as const) {
      await admin.query(
        `insert into accounts (user_id, account_id, provider_id, password)
         values ($1::uuid, $1::text, 'credential', 'hash'), ($1::uuid, $2, 'microsoft', null)`,
        [user, `ms-${tag}`],
      );
      for (const [ws, n] of [
        [A, "1"],
        [B, "2"],
      ] as const) {
        if (user === bo && ws === B) continue;
        const brand = randomUUID();
        await admin.query(
          `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
           values ($1, $2, 'Harbor', 'UTC', 'USD')`,
          [ws, brand],
        );
        await admin.query(
          `insert into api_keys (workspace_id, key_id, name, secret_hash, created_by)
           values ($1, $2, 'Key', $3, $4)`,
          [ws, `${tag}key${n}`.padEnd(16, "0"), HEX("0"), user],
        );
        await admin.query(
          `insert into share_links (workspace_id, link_id, brand_id, view_kind, view_id, secret_hash,
             token_sealed, created_by, label)
           values ($1, $2, $3, 'brand_overview', $3, $4, 'sealed', $5, 'Link')`,
          [ws, `${tag}link${n}`.padEnd(16, "0"), brand, HEX("0"), user],
        );
        await admin.query(
          `insert into invitations (workspace_id, id, email, role, token_hash, invited_by, expires_at)
           values ($1, gen_random_uuid(), $2, 'member', $3, $4, now() + interval '1 day')`,
          [ws, `${tag}${n}@example.com`, randomUUID().replaceAll("-", "").repeat(2), user],
        );
      }
    }
  });

  it("ends an identity provider's answer that's still on its way, and nobody else's", async () => {
    for (const email of ["ada@example.com", "bo@example.com"]) {
      await admin.query(
        `insert into session_handoffs (token_hash, state_hash, workspace_id, sso_email, sso_answered_at,
           host, provider_id, return_path, expires_at)
         values ($1, $2, $3, $4, now(), 'h.example', $5, '/', now() + interval '1 minute')`,
        [randomUUID().replaceAll("-", "").repeat(2), HEX("a"), A, email, provider],
      );
    }
    await run((tx) => endSignIns(tx, ada));
    expect(await count("session_handoffs", "sso_email = 'ada@example.com'")).toBe(0);
    expect(await count("session_handoffs", "sso_email = 'bo@example.com'")).toBe(1);
  });

  it("ends a Google or Microsoft sign-in held for proof, and nobody else's", async () => {
    for (const email of ["ada@example.com", "bo@example.com"]) {
      await admin.query(
        `insert into held_sign_ins (token_hash, provider_id, account_id, email, provider_vouched, proven, return_path)
         values ($1, 'microsoft', 'ms-x', $2, false, true, '/')`,
        [randomUUID().replaceAll("-", "").repeat(2), email],
      );
    }
    await run((tx) => endSignIns(tx, ada));
    expect(await count("held_sign_ins", "email = 'ada@example.com'")).toBe(0);
    expect(await count("held_sign_ins", "email = 'bo@example.com'")).toBe(1);
  });

  it("ends every kind of sign-in, and only that person's", async () => {
    await everyKind(ada);
    await everyKind(ada);
    await everyKind(bo);
    await run((tx) => endSignIns(tx, ada));
    for (const table of ["sessions", "workspace_sessions", "session_handoffs"]) {
      expect(await count(table, `user_id = '${ada}'`), table).toBe(0);
    }
    expect(await count("sessions")).toBe(1);
    expect(await count("workspace_sessions")).toBe(2);
    expect(await count("session_handoffs")).toBe(1);
  });

  it("lists what the account made that works without a sign-in, in every workspace", async () => {
    await admin.query(
      "update share_links set expires_at = now() - interval '1 day' where link_id like 'alink2%'",
    );
    const left = await leftBehind(drizzle(pool), ada);
    expect(left.apiKeys.map((k) => [k.name, k.workspace])).toEqual([
      ["Key", "A"],
      ["Key", "B"],
    ]);
    expect(left.shareLinks.map((l) => [l.name, l.workspace])).toEqual([["Link", "A"]]);
    expect(left.invitations).toBe(2);
    expect(left.workspaces).toEqual(["A", "B"]);
  });

  it("ends every way in and all it made, in every workspace, and nobody else's", async () => {
    await everyKind(ada);
    await everyKind(bo);
    expect(await claim()).toEqual({ apiKeys: 2, shareLinks: 2, invitations: 2 });
    expect(await count("accounts", `user_id = '${ada}'`)).toBe(0);
    expect(await count("sessions", `user_id = '${ada}'`)).toBe(0);
    expect(await count("workspace_sessions", `user_id = '${ada}'`)).toBe(0);
    for (const [table, by] of [
      ["api_keys", "created_by"],
      ["share_links", "created_by"],
      ["invitations", "invited_by"],
    ]) {
      expect(await count(table ?? "", `${by} = '${ada}' and revoked_at is null`), table).toBe(0);
      expect(await count(table ?? "", `${by} = '${bo}' and revoked_at is null`), table).toBe(1);
    }
    const { rows } = await admin.query("select email, email_verified from users order by email");
    expect(rows).toEqual([
      { email: "ada@example.com", email_verified: true },
      { email: "bo@example.com", email_verified: false },
    ]);
    expect(await count("accounts")).toBe(2);
    expect(await count("sessions")).toBe(1);
    // Their place in the workspaces is theirs, with the account.
    expect(await count("memberships", `user_id = '${ada}'`)).toBe(2);
  });

  it("keeps the keys and links its owner recognized, never an invitation or someone else's", async () => {
    const { rows } = await admin.query<{ id: string }>(
      "select id::text from invitations where invited_by = $1",
      [ada],
    );
    const revoked = await claim([
      "akey1".padEnd(16, "0"),
      "alink2".padEnd(16, "0"),
      "bkey1".padEnd(16, "0"),
      ...rows.map((r) => r.id),
    ]);
    expect(revoked).toEqual({ apiKeys: 1, shareLinks: 1, invitations: 2 });
    expect(await count("api_keys", "key_id like 'akey1%' and revoked_at is null")).toBe(1);
    expect(await count("share_links", "link_id like 'alink2%' and revoked_at is null")).toBe(1);
  });

  it("logs it, and each thing revoked, only in the workspaces that keep a log", async () => {
    await claim([], { on: new Set([A]), client: { ip: "203.0.113.9", userAgent: "agent" } });
    const { rows } = await admin.query(
      `select workspace_id, action, actor_user_id, target_label, ip from audit_events order by at`,
    );
    expect(rows).toEqual(
      [
        ["auth.account_claimed", null, "203.0.113.9"],
        ["api_key.revoked", "Key", null],
        ["share_link.revoked", "Link", null],
        ["member.invitation_revoked", "a1@example.com", null],
      ].map(([action, target_label, ip]) => ({
        workspace_id: A,
        action,
        actor_user_id: ada,
        target_label,
        ip,
      })),
    );
  });

  it("takes in a key being made at that moment", async () => {
    const other = await pool.connect();
    try {
      await other.query("begin");
      // As withMember's `hold` does before anything is made.
      await other.query("select 1 from workspaces where id = $1 for key share", [A]);
      await other.query(
        "select 1 from memberships where workspace_id = $1 and user_id = $2 for share",
        [A, ada],
      );
      const claimed = claim();
      await new Promise((r) => setTimeout(r, 200));
      await other.query(
        `insert into api_keys (workspace_id, key_id, name, secret_hash, created_by)
         values ($1, 'latekey000000000', 'Late', $2, $3)`,
        [A, HEX("0"), ada],
      );
      await other.query("commit");
      expect((await claimed).apiKeys).toBe(3);
    } finally {
      other.release();
    }
  });

  it("0129 lets the system role revoke a share link and nothing more, and its down takes both back", async () => {
    const migration = loadMigrations().find((m) => m.id === "0129_account_take_over");
    if (!migration) throw new Error("0129_account_take_over is missing");
    const may = async (column: string) =>
      (
        await admin.query<{ may: boolean }>(
          "select has_column_privilege('backcast_system', 'share_links', $1, 'update') as may",
          [column],
        )
      ).rows[0]?.may;
    expect([await may("revoked_at"), await may("secret_hash"), await may("expires_at")]).toEqual([
      true,
      false,
      false,
    ]);
    await admin.query(
      `delete from accounts where user_id = '${bo}' and provider_id = 'credential'`,
    );
    await admin.query("update accounts set unvouched = true where account_id in ('ms-a', 'ms-b')");
    await admin.query(migration.down);
    expect(await may("revoked_at")).toBe(false);
    // One nobody vouched for goes, since the column that marked it is gone, but never the only way in.
    expect(await count("accounts", "account_id = 'ms-a'")).toBe(0);
    expect(await count("accounts", "account_id = 'ms-b'")).toBe(1);
    // One that made an account for an address nobody has confirmed is marked as it comes back.
    await admin.query(migration.up);
    expect(await may("revoked_at")).toBe(true);
    expect(await count("accounts", "unvouched and account_id = 'ms-b'")).toBe(1);
    expect(await count("accounts", "not unvouched")).toBe(1);
  });
});
