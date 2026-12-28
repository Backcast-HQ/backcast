// Identity providers (ADR 0064): what the core refuses to register, that a domain is one provider's,
// and that a plugin reaches only its own. Against Postgres, through the service a plugin gets.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connect,
  emailDomain,
  listAuditEvents,
  loadMigrations,
  SsoRefusedError,
  ssoServices,
  systemDatabase,
  type AuditContext,
  type Connection,
  type SsoRegistration,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const ENV = { BACKCAST_BASE_URL: "https://app.example.com" };

/** A self-signed certificate, made here: nothing in the repo is a key. */
function certificate(dir: string, ...options: string[]): { cert: string; key: string } {
  const id = randomUUID();
  const [cert, key] = [join(dir, `${id}.crt`), join(dir, `${id}.key`)];
  execFileSync(
    "openssl",
    ["req", "-x509", "-nodes", "-subj", "/CN=idp", "-keyout", key, "-out", cert, ...options],
    { stdio: "ignore" },
  );
  return { cert: readFileSync(cert, "utf8"), key: readFileSync(key, "utf8") };
}

describe("an address's domain", () => {
  it("is what follows its only @", () => {
    expect(emailDomain("Ada@Customer.Example ")).toBe("customer.example");
    for (const odd of [
      "ada",
      "@customer.example",
      "ada@",
      "ada@evil.example@customer.example",
      "ada@customer.example@evil.example",
      "ada@localhost",
      "ada@customer.example.",
      "ada@customer.example,evil.example",
      "ada@customer.example\u0000",
      "ada@[127.0.0.1]",
    ]) {
      expect(emailDomain(odd), odd).toBeNull();
    }
  });
});

describe.runIf(adminUrl)("identity providers", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let conn: Connection;
  let system: SystemDatabase;
  let dir: string;
  let good: { cert: string; key: string };
  const [A, B] = [randomUUID(), randomUUID()];
  const logged = (id: string): Promise<AuditContext> =>
    Promise.resolve({ workspaceId: id, actor: { kind: "system" } });
  const sso = (plugin = "@example/sso") => ssoServices(() => system, logged, plugin, ENV);
  const details = (over: Partial<SsoRegistration> = {}): SsoRegistration => ({
    workspaceId: A,
    entityId: "https://idp.customer.example/metadata",
    ssoUrl: "https://idp.customer.example/sso?tenant=1",
    certificate: good.cert,
    domains: ["customer.example"],
    defaultRole: "member",
    ...over,
  });
  const events = async (id: string) =>
    (await conn.tenant.withWorkspace(id, (tx) => listAuditEvents(tx))).events
      .reverse()
      .map((e) => [e.action, e.actor.kind, e.target?.label]);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "backcast-sso-"));
    good = certificate(dir, "-newkey", "rsa:2048", "-days", "30");
    db = await migratedDatabase("backcast_sso_providers");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl, { max: 4 });
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'sso-a'), ($2, 'B', 'sso-b')",
      [A, B],
    );
  }, 120_000);

  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  beforeEach(async () => {
    await admin.query("delete from sso_providers");
    await admin.query("delete from audit_events");
    await admin.query(
      "update workspaces set delete_after = null, deletion_requested_at = null, deletion_origin = null",
    );
  });

  it("answers what the customer sets up, with an entity ID of its own for each", async () => {
    const one = await sso().register(details({ domains: [" Customer.Example", "b.example"] }));
    const base = "https://app.example.com/auth/sso";
    expect(one).toEqual({
      providerId: expect.any(String),
      serviceProvider: {
        entityId: `${base}/metadata/${one.providerId}`,
        acsUrl: `${base}/acs/${one.providerId}`,
        metadataUrl: `${base}/metadata/${one.providerId}`,
      },
    });
    expect(await system.sso.byId(one.providerId)).toMatchObject({
      workspaceId: A,
      workspaceSlug: "sso-a",
      domains: ["b.example", "customer.example"],
      defaultRole: "member",
    });
    expect((await system.sso.forEmail("x@CUSTOMER.example"))?.id).toBe(one.providerId);
    // A domain isn't its subdomains, or what ends like it.
    for (const email of ["x@sub.customer.example", "x@notcustomer.example", "x@example", "x"]) {
      expect(await system.sso.forEmail(email), email).toBeNull();
    }
    expect(await events(A)).toEqual([
      ["auth.sso_provider_added", "system", "https://idp.customer.example/metadata"],
    ]);
  });

  it("takes a certificate with or without its armor", async () => {
    const bare = good.cert.replace(/-----[^-]+-----|\s/g, "");
    const { providerId } = await sso().register(details({ certificate: bare }));
    expect((await system.sso.byId(providerId))?.certificate).toBe(good.cert);
  });

  it("refuses what it can't trust, in words fit to show, and saves nothing", async () => {
    const weak = certificate(dir, "-newkey", "rsa:1024", "-days", "30").cert;
    const ec = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1"];
    const curve = certificate(dir, ...ec).cert;
    const past = certificate(
      dir,
      "-newkey",
      "rsa:2048",
      "-not_before",
      "20200101000000Z",
      "-not_after",
      "20210101000000Z",
    ).cert;
    for (const [bad, says] of [
      [{ certificate: weak }, /at least 2048 bits/],
      [{ certificate: curve }, /must be RSA/],
      [{ certificate: past }, /expired/],
      [{ certificate: good.key }, /no private key/],
      [{ certificate: `${good.cert}${good.key}` }, /no private key/],
      [{ certificate: `${good.cert}${good.cert}` }, /one certificate/],
      [{ certificate: "nonsense" }, /can read/],
      [{ ssoUrl: "http://idp.customer.example/sso" }, /https/],
      [{ ssoUrl: "javascript:alert(1)" }, /https/],
      [{ ssoUrl: "https://user:pass@idp.example/" }, /https/],
      [{ entityId: " " }, /entity ID/],
      [{ entityId: "a<b" }, /entity ID/],
      [{ domains: [] }, /at least one/],
      [{ domains: ["example"] }, /must be a name/],
      [{ domains: ["*.customer.example"] }, /must be a name/],
      [{ domains: ["a@customer.example"] }, /must be a name/],
      [{ domains: Array.from({ length: 51 }, (_, i) => `d${i}.example`) }, /at most 50/],
      [{ defaultRole: "owner" }, /members or admins/],
      [{ defaultRole: "client" }, /members or admins/],
      [{ workspaceId: "acme" }, /UUID/],
      [{ workspaceId: randomUUID() }, /no such workspace/],
      [{ providerId: randomUUID() }, /no such provider/],
    ] as const) {
      const made = sso().register(details(bad as unknown as Partial<SsoRegistration>));
      await expect(made, JSON.stringify(Object.keys(bad))).rejects.toThrow(SsoRefusedError);
      await expect(made).rejects.toThrow(says);
    }
    expect((await admin.query("select 1 from sso_providers")).rowCount).toBe(0);
    expect(await events(A)).toEqual([]);
  });

  it("gives a domain to one provider, in any workspace, and doesn't say whose it is", async () => {
    await sso().register(details());
    const again = sso().register(
      details({ workspaceId: B, domains: ["b.example", "customer.example"] }),
    );
    await expect(again).rejects.toThrow("Another provider already has customer.example.");
    expect((await admin.query("select 1 from sso_providers")).rowCount).toBe(1);
    // Two at once: one has it.
    const race = await Promise.allSettled(
      [A, B].map((workspaceId) =>
        sso().register(details({ workspaceId, domains: ["race.example"] })),
      ),
    );
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(race.find((r) => r.status === "rejected")?.reason).toBeInstanceOf(SsoRefusedError);
  });

  it("changes and removes a plugin's own, and no other's or another workspace's", async () => {
    const { providerId } = await sso().register(details());
    const change = details({ providerId, domains: ["new.example"], defaultRole: "admin" });
    await expect(sso("@example/other").register(change)).rejects.toThrow(/no such provider/);
    await expect(sso().register({ ...change, workspaceId: B })).rejects.toThrow(/no such provider/);
    expect((await sso().register(change)).providerId).toBe(providerId);
    expect(await system.sso.byId(providerId)).toMatchObject({
      domains: ["new.example"],
      defaultRole: "admin",
    });
    // The domain it gave up is free.
    expect(await system.sso.forEmail("x@customer.example")).toBeNull();

    expect(await sso("@example/other").remove({ workspaceId: A, providerId })).toBe(false);
    expect(await sso().remove({ workspaceId: B, providerId })).toBe(false);
    expect(await sso().remove({ workspaceId: A, providerId: "x" })).toBe(false);
    expect(await sso().remove({ workspaceId: A, providerId })).toBe(true);
    expect(await sso().remove({ workspaceId: A, providerId })).toBe(false);
    expect(await system.sso.byId(providerId)).toBeNull();
    expect((await admin.query("select 1 from sso_domains")).rowCount).toBe(0);
    expect((await events(A)).map(([action]) => action)).toEqual([
      "auth.sso_provider_added",
      "auth.sso_provider_changed",
      "auth.sso_provider_removed",
    ]);
    expect(await events(B)).toEqual([]);
  });

  it("finds the one a member signs in through, and none in a workspace being deleted", async () => {
    const first = await sso().register(details());
    const second = await sso().register(details({ domains: ["second.example"] }));
    expect((await system.sso.forMember(A, "x@second.example"))?.id).toBe(second.providerId);
    expect((await system.sso.forMember(A, "x@elsewhere.example"))?.id).toBe(first.providerId);
    expect(await system.sso.forMember(B, "x@customer.example")).toBeNull();
    await admin.query(
      `update workspaces set delete_after = now() + interval '7 days',
         deletion_requested_at = now(), deletion_origin = 'host' where id = $1`,
      [A],
    );
    expect(await system.sso.byId(first.providerId)).toBeNull();
    expect(await system.sso.forEmail("x@customer.example")).toBeNull();
  });

  it("needs the system role, and is out of the app role's reach", async () => {
    await expect(
      ssoServices(() => undefined, logged, "p", ENV).register(details()),
    ).rejects.toThrow(/DATABASE_SYSTEM_URL/);
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      await app.query("select set_config('app.workspace_id', $1, false)", [A]);
      for (const table of ["sso_providers", "sso_domains"]) {
        await expect(app.query(`select 1 from ${table}`)).rejects.toMatchObject({ code: "42501" });
      }
    } finally {
      await app.end();
    }
  });

  it("goes up and down", async () => {
    const migration = loadMigrations().find((m) => m.id === "0127_sso_providers");
    if (!migration) throw new Error("0127_sso_providers is missing");
    const there = async () =>
      (
        await admin.query<{ n: number }>(
          "select count(*)::int as n from pg_class where relname in ('sso_providers', 'sso_domains')",
        )
      ).rows[0]?.n;
    await admin.query("begin");
    // 0128 builds on it.
    await admin.query(loadMigrations().find((m) => m.id === "0128_sso_sign_in")?.down ?? "");
    await admin.query(migration.down);
    expect(await there()).toBe(0);
    await admin.query(migration.up);
    expect(await there()).toBe(2);
    await admin.query("rollback");
  });

  it("0128 goes up and down with what it holds", async () => {
    const migration = loadMigrations().find((m) => m.id === "0128_sso_sign_in");
    if (!migration) throw new Error("0128_sso_sign_in is missing");
    const { providerId } = await sso().register(details());
    await admin.query("begin");
    try {
      const user = randomUUID();
      const session = randomUUID();
      await admin.query("insert into users (id, email) values ($1, 'x@customer.example')", [user]);
      await admin.query("insert into memberships values ($1, $2, 'member')", [A, user]);
      await admin.query(
        `insert into sessions (id, user_id, token, expires_at)
         values ($1, $2, 't', now() + interval '1 day')`,
        [session, user],
      );
      await admin.query("insert into membership_departures values ($1, 'y@customer.example')", [A]);
      const handoff = (hash: string, columns: string, values: unknown[], minutes = 1) =>
        admin.query(
          `insert into session_handoffs
             (token_hash, state_hash, workspace_id, host, return_path, expires_at, ${columns})
           values ($1, $2, $3, 'app.example.com', '/', now() + make_interval(mins => $4),
             ${values.map((_, n) => `$${n + 5}`).join(", ")})`,
          [hash.repeat(64), "f".repeat(64), A, minutes, ...values],
        );
      await handoff("a", "user_id, sign_in_id", [user, session]);
      // A provider's own answer names an address and nobody, and has longer.
      const answered = ["x@customer.example", providerId, new Date()];
      const by = "sso_email, provider_id, sso_answered_at";
      await handoff("b", by, answered, 9);
      for (const [columns, values, minutes] of [
        ["user_id, sign_in_id", [user, session], 3],
        [by, answered, 11],
        ["sso_email, provider_id", ["x@customer.example", providerId], 1],
        ["user_id, provider_id", [user, providerId], 1],
        [`user_id, ${by}`, [user, ...answered], 1],
        ["sso_email, sign_in_id, sso_answered_at", ["x@customer.example", session, new Date()], 1],
        ["user_id, sign_in_id, sso_answered_at", [user, session, new Date()], 1],
      ] as const) {
        await admin.query("savepoint s");
        await expect(handoff("c", columns, [...values], minutes), columns).rejects.toMatchObject({
          code: "23514",
        });
        await admin.query("rollback to savepoint s");
      }
      await admin.query(migration.down);
      expect((await admin.query("select token_hash from session_handoffs")).rows).toEqual([
        { token_hash: "a".repeat(64) },
      ]);
      await admin.query(migration.up);
      const { rows } = await admin.query("select made_by_provider from users where id = $1", [
        user,
      ]);
      expect(rows).toEqual([{ made_by_provider: false }]);
      // Who left before it isn't known, and it doesn't guess.
      expect((await admin.query("select 1 from membership_departures")).rowCount).toBe(0);
    } finally {
      await admin.query("rollback");
    }
  });
});
