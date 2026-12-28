// A link that sets a new password (ADR 0065): what it ends, whose the account is after, and what it
// must never do. The operator's command is run as it is on a server.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAuth, heldCookieName, type AccountChange } from "../src/index.ts";
import { BASE, PROVIDERS, trip } from "./providers.ts";

const OLD = "correct horse battery staple";
const NEW = "a different long password";
const ADA = "ada@example.com";
const HEADERS = new Headers({ "user-agent": "agent" });
const NOTHING = new Set<string>();
const DB_PACKAGE = fileURLToPath(new URL("../../db/", import.meta.url));

describe.runIf(adminUrl)("a password reset", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let made: ReturnType<typeof createAuth>;
  let told: AccountChange[] = [];
  const [workspace, provider] = [randomUUID(), randomUUID()];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_reset");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    made = createAuth({
      systemDatabaseUrl: db.systemUrl,
      secret: "a-test-only-secret-at-least-32-characters",
      baseURL: BASE,
      allowSignUp: async () => true,
      socialProviders: PROVIDERS,
      heldSignInPath: "/sign-in/account",
      accountLog: async (workspaces) => ({
        on: new Set(workspaces.map((w) => w.id)),
        client: { ip: "203.0.113.9", userAgent: "agent" },
      }),
      onAccountChange: (change) => void told.push(change),
    });
  }, 120_000);
  afterAll(async () => {
    await made?.close();
    await admin?.end();
    await db?.drop();
  });

  let userId = "";
  const rows = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
    (await admin.query<T>(text, values)).rows;
  const count = async (from: string) => (await rows(`select 1 from ${from}`)).length;
  const signIn = (password: string) =>
    made.auth.api.signInEmail({ body: { email: ADA, password } });
  const ask = async () => {
    const got = await made.resets.request(ADA);
    return got && got !== "enough" ? got.token : "";
  };
  const reset = (token: string, password = NEW, keep: ReadonlySet<string> = NOTHING) =>
    made.resets.reset(token, password, keep, HEADERS);
  const confirm = (yes: boolean) => admin.query("update users set email_verified = $1", [yes]);

  beforeEach(async () => {
    for (const table of ["workspaces", "users", "verifications"]) {
      await admin.query(`delete from ${table}`);
    }
    await made.signUpWithPassword({ name: "Ada", email: ADA, password: OLD }, new Headers());
    told = [];
    userId = (await rows<{ id: string }>("select id from users"))[0]?.id ?? "";
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'W', 'reset-w')", [
      workspace,
    ]);
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')",
      [workspace, userId],
    );
    await admin.query(
      `insert into sso_providers (id, workspace_id, registered_by, entity_id, sso_url, certificate, default_role)
       values ($1, $2, 'test', 'idp', 'https://idp.example/sso', 'pem', 'member')`,
      [provider, workspace],
    );
    await admin.query(
      `insert into workspace_sessions (token_hash, workspace_id, user_id, host, provider_id, expires_at)
       values ($1, $2, $3, 'app.example', $4, now() + interval '1 day')`,
      ["b".repeat(64), workspace, userId, provider],
    );
    for (const id of ["key1", "key2"]) {
      await admin.query(
        `insert into api_keys (workspace_id, key_id, name, secret_hash, created_by)
         values ($1, $2, $2, $3, $4)`,
        [workspace, id.padEnd(16, "0"), "0".repeat(64), userId],
      );
    }
  });

  it("sets the password once, ends every sign-in of every kind, and signs nobody in", async () => {
    await confirm(true);
    const [token, other] = [await ask(), await ask()];
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(await rows("select * from password_resets"))).not.toContain(token);
    // Looking doesn't use it up, however often a mail scanner does.
    for (let i = 0; i < 3; i++) {
      expect(await made.resets.view(token)).toEqual({ email: ADA, takeOver: null, removes: [] });
    }
    expect(await count("sessions")).toBeGreaterThan(0);
    expect(await reset(token)).toEqual({
      ok: true,
      email: ADA,
      tookOver: null,
      removed: [],
    });
    expect(await count("sessions")).toBe(0);
    expect(await count("workspace_sessions")).toBe(0);
    await expect(signIn(OLD)).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    await signIn(NEW);
    // Neither it nor the other one works now.
    for (const used of [token, other]) {
      expect(await made.resets.view(used)).toBeNull();
      expect(await reset(used, "yet another long password")).toMatchObject({ reason: "expired" });
    }
    await signIn(NEW);
    // A confirmed account keeps what it made.
    expect(await count("api_keys where revoked_at is null")).toBe(2);
    expect(told).toMatchObject([{ type: "password_reset", way: "password", user: { email: ADA } }]);
    expect(await rows("select action, summary, ip from audit_events")).toEqual([
      {
        action: "auth.password_changed",
        summary: "Set a new password with a link from their email.",
        ip: "203.0.113.9",
      },
    ]);
  });

  it("lets one of several at once through", async () => {
    const [one, two] = [await ask(), await ask()];
    const all = await Promise.all([one, one, two, two].map((t, i) => reset(t, `${NEW} ${i}`)));
    expect(all.filter((r) => r.ok)).toHaveLength(1);
    await signIn(`${NEW} ${all.findIndex((r) => r.ok)}`);
  });

  it("makes a never confirmed account its address's owner's, but for what they recognize", async () => {
    // Somebody else made it, and added a Microsoft account of their own with the password.
    const back = await trip(made, "microsoft", { sub: "ms-x", email: ADA, vouched: false });
    const held = [...back.cookies.values()].find((v) => /^[A-Za-z0-9_-]{43}$/.test(v)) ?? "";
    expect(await made.held.withPassword(held, OLD, HEADERS)).toMatchObject({ ok: true });
    const token = await ask();
    const view = await made.resets.view(token);
    expect(view?.takeOver?.apiKeys.map((k) => k.id)).toEqual([
      "key1".padEnd(16, "0"),
      "key2".padEnd(16, "0"),
    ]);
    expect(await reset(token, NEW, new Set(["key2".padEnd(16, "0")]))).toMatchObject({
      ok: true,
      tookOver: { apiKeys: 1 },
    });
    expect(await rows("select provider_id, unvouched from accounts")).toEqual([
      { provider_id: "credential", unvouched: false },
    ]);
    expect(await rows("select email_verified from users")).toEqual([{ email_verified: true }]);
    expect(await count("sessions")).toBe(0);
    await signIn(NEW);
  });

  /** Somebody's Microsoft account joined with the old password, or with a moment in the mailbox. */
  async function joinMicrosoft(by: "password" | "mailbox"): Promise<void> {
    const back = await trip(made, "microsoft", { sub: "ms-x", email: ADA, vouched: false });
    const held = back.cookies.get(heldCookieName(false)) ?? "";
    if (by === "password") {
      expect(await made.held.withPassword(held, OLD, HEADERS)).toMatchObject({ ok: true });
      return;
    }
    const mail = await made.held.link(held);
    expect(await made.held.followLink(held, mail?.link ?? "")).toBe(true);
    expect(await made.held.asOwner(held, NOTHING, HEADERS)).toMatchObject({ ok: true });
  }

  for (const by of ["password", "mailbox"] as const) {
    it(`removes a Microsoft account joined by ${by} that nobody vouched for, and keeps one that was`, async () => {
      await confirm(true);
      await trip(made, "google", { sub: "g-ada", email: ADA, vouched: true });
      await joinMicrosoft(by);
      expect(await count("accounts")).toBe(3);
      told = [];
      const token = await ask();
      expect(await made.resets.view(token)).toMatchObject({ removes: ["microsoft"] });
      expect(await reset(token)).toMatchObject({ ok: true, removed: ["microsoft"] });
      expect(await rows("select provider_id from accounts order by 1")).toEqual([
        { provider_id: "credential" },
        { provider_id: "google" },
      ]);
      expect(told).toMatchObject([{ type: "password_reset", removed: ["microsoft"] }]);
      // Back again, it's a stranger's.
      const again = await trip(made, "microsoft", { sub: "ms-x", email: ADA, vouched: false });
      expect(again.location).toBe(`${BASE}/sign-in/account`);
      expect(await count("sessions")).toBe(0);
    });
  }

  it("gives a first password to someone who only used Google, or an identity provider", async () => {
    await admin.query("delete from accounts");
    await confirm(true);
    expect(await reset(await ask())).toMatchObject({ ok: true, tookOver: null });
    await signIn(NEW);
    // Made by an identity provider: no way in of its own, and never confirmed (ADR 0064).
    await admin.query("delete from accounts");
    await admin.query("update users set made_by_provider = true");
    await confirm(false);
    const token = await ask();
    expect(await made.resets.view(token)).toEqual({ email: ADA, takeOver: null, removes: [] });
    expect(await reset(token)).toMatchObject({ ok: true, tookOver: null });
    expect(await count("api_keys where revoked_at is null")).toBe(2);
    expect(await rows("select email_verified from users")).toEqual([{ email_verified: true }]);
    await signIn(NEW);
  });

  it("takes over an account with no way in that no identity provider made", async () => {
    await admin.query("delete from accounts");
    const token = await ask();
    expect(await made.resets.view(token)).toMatchObject({ takeOver: { workspaces: ["W"] } });
    expect(await reset(token)).toMatchObject({ ok: true, tookOver: { apiKeys: 2 } });
    const back = await trip(made, "google", { sub: "g-ada", email: ADA, vouched: true });
    expect(back.location).toBe("/w/home");
  });

  for (const opened of [true, false]) {
    it(`ends a held sign-in whose mailed link was ${opened ? "" : "not yet "}opened`, async () => {
      await confirm(true);
      const back = await trip(made, "microsoft", { sub: "ms-x", email: ADA, vouched: false });
      const held = back.cookies.get(heldCookieName(false)) ?? "";
      const mail = await made.held.link(held);
      if (opened) expect(await made.held.followLink(held, mail?.link ?? "")).toBe(true);
      expect(await reset(await ask())).toMatchObject({ ok: true });
      expect(await made.held.followLink(held, mail?.link ?? "")).toBe(false);
      expect(await made.held.asOwner(held, NOTHING, HEADERS)).toEqual({
        ok: false,
        reason: "expired",
      });
      expect(await rows("select provider_id from accounts")).toEqual([
        { provider_id: "credential" },
      ]);
    });
  }

  it("refuses a password that's too short or too long without using the link up", async () => {
    const token = await ask();
    expect(await reset(token, "short")).toEqual({ ok: false, reason: "too_short" });
    expect(await reset(token, "x".repeat(129))).toEqual({ ok: false, reason: "too_long" });
    expect(await reset(token)).toMatchObject({ ok: true });
  });

  it("does nothing with a link that ran out or never was, or an address with no account", async () => {
    expect(await made.resets.request("nobody@example.com")).toBeNull();
    const token = await ask();
    await admin.query(
      "update password_resets set created_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute'",
    );
    for (const bad of [token, "", "x", randomUUID(), token.slice(1)]) {
      expect(await made.resets.view(bad)).toBeNull();
      expect(await reset(bad)).toEqual({ ok: false, reason: "expired" });
    }
    await signIn(OLD);
    // The next one asked for sweeps it.
    await ask();
    expect(await count("password_resets")).toBe(1);
  });

  describe("from the server's operator", () => {
    const at = (base: string, ...args: string[]) =>
      promisify(execFile)("npx", ["tsx", "src/reset-password-cli.ts", ...args], {
        cwd: DB_PACKAGE,
        env: { ...process.env, DATABASE_SYSTEM_URL: db.systemUrl, BACKCAST_BASE_URL: base },
      });
    const command = (...args: string[]) => at(`${BASE}/`, ...args);

    it("says nothing of this machine when the link is to a real address", async () => {
      for (const base of ["https://app.example.com", "https://localhost.example.com"]) {
        const { stdout } = await at(base, ADA);
        expect(stdout).toContain(`${base}/reset-password#`);
        expect(stdout).not.toContain("only on this machine");
        expect(stdout).not.toContain("BACKCAST_BASE_URL");
      }
      const { stdout } = await at("http://127.0.0.1:3000", ADA);
      expect(stdout).toContain("http://127.0.0.1:3000 opens only on this machine.");
    }, 60_000);

    it("prints a link that sets the password, and shows nothing about whose the address is", async () => {
      const { stdout } = await command("Ada@Example.com");
      // On the machine itself: nobody else can open it.
      expect(stdout).toContain("http://localhost:3000 opens only on this machine.");
      expect(stdout).toContain("set BACKCAST_BASE_URL");
      const token = /http:\/\/localhost:3000\/reset-password#([A-Za-z0-9_-]{43})\n/.exec(
        stdout,
      )?.[1];
      expect(await made.resets.view(token ?? "")).toEqual({
        email: ADA,
        takeOver: null,
        removes: [],
      });
      expect(await reset(token ?? "")).toEqual({
        ok: true,
        email: ADA,
        tookOver: null,
        removed: [],
      });
      // Passed on by hand: the address is no more confirmed than it was, and nothing is taken over.
      expect(await rows("select email_verified from users")).toEqual([{ email_verified: false }]);
      expect(await count("api_keys where revoked_at is null")).toBe(2);
      expect(await count("sessions")).toBe(0);
      expect(await rows("select summary from audit_events")).toEqual([
        { summary: "Set a new password with a link from whoever runs the server." },
      ]);
      await signIn(NEW);

      // It says nothing about the address, but a Microsoft account nobody vouched for still goes.
      const back = await trip(made, "microsoft", { sub: "ms-x", email: ADA, vouched: false });
      const held = back.cookies.get(heldCookieName(false)) ?? "";
      expect(await made.held.withPassword(held, NEW, HEADERS)).toMatchObject({ ok: true });
      const second = /#([A-Za-z0-9_-]{43})\n/.exec((await command(ADA)).stdout)?.[1] ?? "";
      expect(await reset(second, OLD)).toMatchObject({ ok: true, removed: ["microsoft"] });
      expect(await rows("select provider_id from accounts")).toEqual([
        { provider_id: "credential" },
      ]);
    }, 60_000);

    it("says so when there's no such account, and makes no link", async () => {
      await expect(command("nobody@example.com")).rejects.toMatchObject({
        code: 1,
        stderr: expect.stringContaining("There's no account for nobody@example.com"),
      });
      await expect(command()).rejects.toMatchObject({ code: 64 });
      expect(await count("password_resets")).toBe(0);
    }, 60_000);
  });
});
