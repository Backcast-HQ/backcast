// Google and Microsoft for an address that has an account already (ADR 0065), through Better Auth's
// own callback: what's joined, what's held, what the page may show, and who ends up in the account.
import { randomUUID } from "node:crypto";
import { adminUrl, deadlockOnce, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAuth, heldCookieName, type AccountChange } from "../src/index.ts";
import { BASE, PROVIDERS, trip } from "./providers.ts";

const PASSWORD = "correct horse battery staple";
const HELD = "/sign-in/account";
const ADA = "ada@example.com";
const HEADERS = new Headers({ "user-agent": "agent" });
const NOTHING = new Set<string>();

describe.runIf(adminUrl)("a provider's sign-in for an address with an account", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let made: ReturnType<typeof createAuth>;
  let strict: ReturnType<typeof createAuth>;
  let told: AccountChange[] = [];
  const workspace = randomUUID();

  const config = () => ({
    systemDatabaseUrl: db.systemUrl,
    secret: "a-test-only-secret-at-least-32-characters",
    baseURL: BASE,
    allowSignUp: async () => true,
    socialProviders: PROVIDERS,
    heldSignInPath: HELD,
    joinedCookie: { name: "joined" },
    accountLog: async (workspaces: { id: string }[]) => ({
      on: new Set(workspaces.map((w) => w.id)),
      client: { ip: "203.0.113.9", userAgent: "agent" },
    }),
    onAccountChange: (change: AccountChange) => void told.push(change),
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_held");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    made = createAuth(config());
    strict = createAuth({ ...config(), emailVerification: { send: async () => undefined } });
  }, 120_000);
  afterAll(async () => {
    await made?.close();
    await strict?.close();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    told = [];
    for (const table of ["held_sign_ins", "verifications", "workspaces", "users"]) {
      await admin.query(`delete from ${table}`);
    }
  });

  const rows = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
    (await admin.query<T>(text, values)).rows;
  const ways = async (email = ADA) =>
    (
      await rows<{ way: string }>(
        `select a.provider_id || case when a.unvouched then ' unvouched' else '' end as way
         from accounts a join users u on u.id = a.user_id where u.email = $1 order by 1`,
        [email],
      )
    ).map((r) => r.way);
  const confirmed = async (email = ADA) =>
    (
      await rows<{ yes: boolean }>("select email_verified as yes from users where email = $1", [
        email,
      ])
    )[0]?.yes;
  const sessions = async () => (await rows("select 1 from sessions")).length;

  /** An account made with a password, its address confirmed or not, in a workspace. */
  async function withPassword({ confirm = false, email = ADA } = {}): Promise<string> {
    await made.signUpWithPassword({ name: "Ada", email, password: PASSWORD }, new Headers());
    const [user] = await rows<{ id: string }>(
      "update users set email_verified = $2 where email = $1 returning id",
      [email, confirm],
    );
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'W', 'held-w')", [
      workspace,
    ]);
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner')",
      [workspace, user?.id],
    );
    return user?.id ?? "";
  }
  async function key(userId: string, id: string): Promise<string> {
    const keyId = id.padEnd(16, "0");
    await admin.query(
      `insert into api_keys (workspace_id, key_id, name, secret_hash, created_by)
       values ($1, $2, $2, $3, $4)`,
      [workspace, keyId, "0".repeat(64), userId],
    );
    return keyId;
  }
  const signIn = (password = PASSWORD, auth = made) =>
    auth.auth.api.signInEmail({ body: { email: ADA, password } });

  const google = { sub: "g-ada", email: ADA, vouched: true };
  const tenant = { sub: "ms-tenant", email: ADA, vouched: false };
  /** The browser's token for a sign-in that was held. */
  async function hold(provider: "google" | "microsoft", claims = google, auth = made) {
    const back = await trip(auth, provider, claims);
    expect(back.location).toBe(`${BASE}${HELD}`);
    return back.cookies.get(heldCookieName(false)) ?? "";
  }

  it("holds a vouched sign-in for an account never confirmed, and joins nothing", async () => {
    await withPassword();
    const before = await sessions();
    const back = await trip(made, "google", { ...google, email: "Ada@Example.com" });
    expect(back.status).toBe(302);
    // Nothing in the address, and the token only in a cookie script can't read.
    expect(back.location).toBe(`${BASE}${HELD}`);
    const token = back.cookies.get(heldCookieName(false)) ?? "";
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const cookie = back.setCookies.find((c) => c.startsWith(heldCookieName(false)));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Max-Age=900/i);
    expect(back.cookies.has("better-auth.session_token")).toBe(false);
    expect(await ways()).toEqual(["credential"]);
    expect(await sessions()).toBe(before);
    expect(await confirmed()).toBe(false);
    // Only a hash is kept, and none of the provider's tokens.
    const [held] = await rows("select * from held_sign_ins");
    expect(JSON.stringify(held)).not.toContain(token);
    expect(JSON.stringify(held)).not.toContain("access-token");
    expect(held).toMatchObject({
      provider_id: "google",
      account_id: "g-ada",
      return_path: "/w/home",
    });
    expect(told).toEqual([]);
  });

  it("names the cookie so that over https no other host can set it", () => {
    expect(heldCookieName(true)).toBe("__Host-backcast-held-sign-in");
  });

  it("goes on with the password, once: both ways work, and the address is confirmed", async () => {
    const userId = await withPassword();
    const mine = await key(userId, "mine");
    const token = await hold("google");
    expect(await made.held.withPassword(token, "not the password at all", HEADERS)).toEqual({
      ok: false,
      reason: "wrong_password",
    });
    const before = await sessions();
    expect(await made.held.withPassword(token, PASSWORD, HEADERS)).toEqual({
      ok: true,
      returnPath: "/w/home",
      way: "google",
      tookOver: null,
      signedUp: false,
    });
    expect(await ways()).toEqual(["credential", "google"]);
    expect(await confirmed()).toBe(true);
    // Signed in, and signed out nowhere; nothing they made is touched.
    expect(await sessions()).toBe(before + 1);
    expect(
      await rows("select 1 from api_keys where key_id = $1 and revoked_at is null", [mine]),
    ).toHaveLength(1);
    expect(told).toMatchObject([{ type: "way_added", way: "google", user: { email: ADA } }]);
    expect(await rows("select action, ip from audit_events")).toEqual([
      { action: "auth.way_added", ip: "203.0.113.9" },
    ]);
    // Used up.
    expect(await made.held.withPassword(token, PASSWORD, HEADERS)).toMatchObject({
      reason: "expired",
    });
    expect(await made.held.view(token)).toBeNull();
    // From now on, both, with no page between.
    expect((await trip(made, "google", google)).location).toBe("/w/home");
    await signIn();
  });

  it("gives five tries between any number at once, and then not even the right password", async () => {
    await withPassword();
    const token = await hold("google");
    const tries = await Promise.all(
      Array.from({ length: 12 }, () => made.held.withPassword(token, "wrong wrong wrong", HEADERS)),
    );
    const reasons = tries.map((t) => (t.ok ? "ok" : t.reason));
    expect(reasons.filter((r) => r === "wrong_password")).toHaveLength(5);
    expect(reasons.filter((r) => r === "expired")).toHaveLength(7);
    expect(await made.held.withPassword(token, PASSWORD, HEADERS)).toMatchObject({
      reason: "expired",
    });
    expect(await made.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({ reason: "expired" });
  });

  it("lets the address's owner in without the password, and whoever made the account out", async () => {
    const userId = await withPassword();
    const [kept, gone] = [await key(userId, "kept"), await key(userId, "gone")];
    await signIn();
    const provider = randomUUID();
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
    // An attempt of the other person's own, waiting for a link.
    const theirs = await hold("microsoft", tenant);

    const token = await hold("google");
    const view = await made.held.view(token);
    expect(view).toMatchObject({
      proven: true,
      provider: "google",
      email: ADA,
      account: {
        hasPassword: true,
        takeOver: { invitations: 0, workspaces: ["W"], shareLinks: [] },
      },
    });
    expect(view?.proven && view.account?.takeOver?.apiKeys.map((k) => k.name)).toEqual([
      kept,
      gone,
    ]);

    expect(await made.held.asOwner(token, new Set([kept]), HEADERS)).toEqual({
      ok: true,
      returnPath: "/w/home",
      way: "google",
      tookOver: { apiKeys: 1, shareLinks: 0, invitations: 0 },
      signedUp: false,
    });
    expect(await ways()).toEqual(["google"]);
    expect(await confirmed()).toBe(true);
    // One session: the owner's.
    expect(await sessions()).toBe(1);
    expect(await rows("select 1 from workspace_sessions")).toHaveLength(0);
    expect(await rows("select key_id from api_keys where revoked_at is null")).toEqual([
      { key_id: kept },
    ]);
    expect(await made.held.view(theirs)).toBeNull();
    await expect(signIn()).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    expect(told).toMatchObject([{ type: "taken_over", way: "google", revoked: { apiKeys: 1 } }]);
    const log = await rows<{ action: string }>("select action from audit_events order by at");
    expect(log.map((e) => e.action)).toEqual([
      "auth.account_claimed",
      "api_key.revoked",
      "auth.way_added",
    ]);
    expect(await made.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({ reason: "expired" });
  });

  it("lets one of two at once through", async () => {
    await withPassword();
    const token = await hold("google");
    const both = await Promise.all([
      made.held.asOwner(token, NOTHING, HEADERS),
      made.held.asOwner(token, NOTHING, HEADERS),
    ]);
    expect(both.filter((o) => o.ok)).toHaveLength(1);
    expect(await sessions()).toBe(1);
  });

  it("joins a confirmed account with no page, and says so", async () => {
    await withPassword({ confirm: true });
    const first = await trip(made, "google", google);
    expect(first.location).toBe("/w/home");
    // For the page after to say so, once: signing in again leaves none.
    expect(first.cookies.get("joined")).toBe("google");
    expect(
      (await trip(made, "microsoft", { sub: "ms-ada", email: ADA, vouched: true })).location,
    ).toBe("/w/home");
    expect(await ways()).toEqual(["credential", "google", "microsoft"]);
    expect(told.map((t) => [t.type, t.way])).toEqual([
      ["way_added", "google"],
      ["way_added", "microsoft"],
    ]);
    // Again: signed in, and nothing to say.
    expect((await trip(made, "google", google)).cookies.has("joined")).toBe(false);
    expect(told).toHaveLength(2);
    expect(await rows("select 1 from audit_events where action = 'auth.way_added'")).toHaveLength(
      2,
    );
  });

  it("answers the same for an address a provider doesn't vouch for, account or not", async () => {
    await withPassword({ confirm: true });
    const answers = [];
    for (const [sub, email] of [
      ["ms-1", ADA],
      ["ms-2", "nobody@example.com"],
    ] as const) {
      const back = await trip(made, "microsoft", { sub, email, vouched: false });
      const token = back.cookies.get(heldCookieName(false)) ?? "";
      const view = await made.held.view(token);
      expect(view).toEqual({ proven: false, provider: "microsoft", email });
      const owner = await made.held.asOwner(token, NOTHING, HEADERS);
      const wrong = await made.held.withPassword(token, "wrong wrong wrong", HEADERS);
      answers.push({
        status: back.status,
        location: back.location,
        names: [...back.cookies.keys()],
        owner,
        wrong,
      });
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]).toMatchObject({
      location: `${BASE}${HELD}`,
      owner: { reason: "not_proven" },
      wrong: { reason: "wrong_password" },
    });
    expect(await ways()).toEqual(["credential"]);
    expect(await rows("select 1 from users")).toHaveLength(1);
  });

  it("joins one it doesn't vouch for on the password, marked, and confirms nothing", async () => {
    await withPassword();
    const token = await hold("microsoft", tenant);
    expect(await made.held.withPassword(token, PASSWORD, HEADERS)).toMatchObject({ ok: true });
    expect(await ways()).toEqual(["credential", "microsoft unvouched"]);
    expect(await confirmed()).toBe(false);
    expect((await trip(made, "microsoft", tenant)).location).toBe("/w/home");
    // The owner, coming with Google, still turns it out.
    const owner = await hold("google");
    expect(await made.held.asOwner(owner, NOTHING, HEADERS)).toMatchObject({ ok: true });
    expect(await ways()).toEqual(["google"]);
    expect((await trip(made, "microsoft", tenant)).location).toBe(`${BASE}${HELD}`);
  });

  it("never confirms the address by itself while a password nobody proved goes on working", async () => {
    await withPassword();
    // On the account already, from before the provider vouched for the address.
    await admin.query(
      "insert into accounts (user_id, account_id, provider_id) select id, 'ms-ada', 'microsoft' from users",
    );
    const microsoft = { sub: "ms-ada", email: ADA, vouched: true };
    expect((await trip(made, "microsoft", microsoft)).location).toBe("/w/home");
    expect(await confirmed()).toBe(false);
    // So Google still asks, and the owner can turn the password out.
    await hold("google");
    // With no password there's nothing to leave working.
    await admin.query("delete from accounts where provider_id = 'credential'");
    await trip(made, "microsoft", { ...microsoft, email: "else@example.com" });
    expect(await confirmed()).toBe(false);
    await trip(made, "microsoft", microsoft);
    expect(await confirmed()).toBe(true);
  });

  it("doesn't let a password past an install that asks people to confirm their address", async () => {
    await withPassword();
    const token = await hold("microsoft", tenant, strict);
    expect(await strict.held.withPassword(token, PASSWORD, HEADERS)).toEqual({
      ok: false,
      reason: "unconfirmed",
    });
    expect(await ways()).toEqual(["credential"]);
    // Google vouches, and that confirms it.
    const vouched = await hold("google", google, strict);
    expect(await strict.held.withPassword(vouched, PASSWORD, HEADERS)).toMatchObject({ ok: true });
  });

  it("takes a mailed link only in the browser that asked, and then as if it were vouched for", async () => {
    await withPassword();
    const token = await hold("microsoft", tenant);
    const first = await made.held.link(token);
    const mail = await made.held.link(token);
    expect(mail?.email).toBe(ADA);
    const link = mail?.link ?? "";
    expect(JSON.stringify(await rows("select * from held_sign_ins"))).not.toContain(link);
    // Its owner opening what somebody else asked for, in a browser with no cookie or another's.
    const other = await hold("microsoft", { ...tenant, sub: "ms-other" });
    for (const [browser, opened] of [
      ["", link],
      [other, link],
      [token, first?.link ?? ""],
      [token, token],
    ] as const) {
      expect(await made.held.followLink(browser, opened)).toBe(false);
    }
    expect(await made.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({
      reason: "not_proven",
    });
    expect(await made.held.followLink(token, link)).toBe(true);
    expect(await made.held.followLink(token, link)).toBe(false);
    expect(await made.held.link(token)).toBeNull();
    expect(await made.held.view(token)).toMatchObject({
      proven: true,
      account: { hasPassword: true },
    });
    expect(await made.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({ ok: true });
    // The link proved the address. Whose the Microsoft account is, nobody vouched for.
    expect(await ways()).toEqual(["microsoft unvouched"]);
  });

  it("joins a confirmed account after a mailed link, and takes nothing away", async () => {
    await withPassword({ confirm: true });
    await signIn();
    const token = await hold("microsoft", tenant);
    const mail = await made.held.link(token);
    await made.held.followLink(token, mail?.link ?? "");
    expect(await made.held.view(token)).toMatchObject({ account: { takeOver: null } });
    const before = await sessions();
    expect(await made.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({
      ok: true,
      tookOver: null,
    });
    expect(await ways()).toEqual(["credential", "microsoft unvouched"]);
    expect(await sessions()).toBe(before + 1);
    // Until Microsoft does vouch for it, though Postgres ends the first try at that in a deadlock.
    const deadlock = await deadlockOnce(admin, "update of unvouched", "accounts");
    try {
      await trip(made, "microsoft", { ...tenant, vouched: true });
      expect(await deadlock.writes()).toBe(2);
    } finally {
      await deadlock.end();
    }
    expect(await ways()).toEqual(["credential", "microsoft"]);
  });

  it("mails no link for an address with no account", async () => {
    const back = await trip(made, "microsoft", { ...tenant, email: "nobody@example.com" });
    const token = back.cookies.get(heldCookieName(false)) ?? "";
    expect(await made.held.link(token)).toBeNull();
    expect(await made.held.view(token)).toMatchObject({ proven: false });
  });

  it("never makes an account on the word of a provider that doesn't vouch, whatever the host's rule", async () => {
    const asked: { email: string; emailVerified: boolean }[] = [];
    let letIn = true;
    const open = createAuth({
      ...config(),
      allowSocialSignUp: async (user) => {
        asked.push(user);
        return letIn;
      },
    });
    try {
      await withPassword();
      // An address with an account, and a free one: the same page, and the rule isn't asked.
      const tokens = [];
      for (const [sub, email] of [
        ["ms-1", ADA],
        ["ms-2", "free@example.com"],
      ] as const) {
        const back = await trip(open, "microsoft", { sub, email, vouched: false });
        expect(back.location).toBe(`${BASE}${HELD}`);
        tokens.push(back.cookies.get(heldCookieName(false)) ?? "");
      }
      expect(await rows("select 1 from users")).toHaveLength(1);
      expect(asked).toEqual([]);

      // The owner of the free one opens the link mailed to it, and the rule is told it's proven.
      const token = tokens[1] ?? "";
      const mail = await open.held.link(token);
      expect(mail?.email).toBe("free@example.com");
      expect(await open.held.followLink(token, mail?.link ?? "")).toBe(true);
      expect(await open.held.view(token)).toEqual({
        proven: true,
        provider: "microsoft",
        email: "free@example.com",
        account: null,
      });
      letIn = false;
      expect(await open.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({
        reason: "no_sign_up",
      });
      letIn = true;
      const both = await Promise.all([
        open.held.asOwner(token, NOTHING, HEADERS),
        open.held.asOwner(token, NOTHING, HEADERS),
      ]);
      // Whichever of the two made the account, and whichever joins it.
      expect(both.filter((o) => o.ok)).toMatchObject([{ signedUp: true, tookOver: null }]);
      expect(new Set(asked.map((a) => a.emailVerified))).toEqual(new Set([true]));
      expect(await ways("free@example.com")).toEqual(["microsoft unvouched"]);
      expect(await confirmed("free@example.com")).toBe(true);
      expect(await rows("select name from users where email = 'free@example.com'")).toEqual([
        { name: "Someone" },
      ]);
      expect(told).toEqual([]);
      const again = await trip(open, "microsoft", {
        sub: "ms-2",
        email: "free@example.com",
        vouched: false,
      });
      expect(again.location).toBe("/w/home");
    } finally {
      await open.close();
    }
  });

  it("tells an existing owner when a link mailed to them adds a way in", async () => {
    await withPassword({ confirm: true });
    const token = await hold("microsoft", tenant);
    const mail = await made.held.link(token);
    expect(await made.held.followLink(token, mail?.link ?? "")).toBe(true);
    expect(await made.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({
      ok: true,
      signedUp: false,
      tookOver: null,
    });
    expect(told).toMatchObject([{ type: "way_added", way: "microsoft", user: { email: ADA } }]);
  });

  it("tells a new person of no change, when a second press overtakes the one that made the account", async () => {
    let waiting = false;
    let go = () => {};
    const overtaken = new Promise<void>((done) => (go = done));
    const open = createAuth({
      ...config(),
      allowSocialSignUp: async () => true,
      // Asked once the account is there and before anything joins it: the first press stops here.
      accountLog: async () => {
        if (!waiting) {
          waiting = true;
          await overtaken;
        }
        return { on: new Set<string>(), client: { ip: null, userAgent: null } };
      },
    });
    try {
      const token = await hold("microsoft", tenant, open);
      const mail = await open.held.link(token);
      expect(await open.held.followLink(token, mail?.link ?? "")).toBe(true);
      const first = open.held.asOwner(token, NOTHING, HEADERS);
      while (!waiting) await new Promise((r) => setTimeout(r, 5));
      expect(await open.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({
        ok: true,
        signedUp: true,
      });
      go();
      expect(await first).toEqual({ ok: false, reason: "expired" });
      expect(told).toEqual([]);
      expect(await ways()).toEqual(["microsoft unvouched"]);
    } finally {
      go();
      await open.close();
    }
  });

  it("refuses an address that lowercasing turns into somebody else's", async () => {
    await withPassword({ confirm: true, email: "kate@example.com" });
    for (const email of ["\u212Aate@example.com", "kate@ex\uFF41mple.com"]) {
      for (const vouched of [true, false]) {
        const back = await trip(made, "google", { sub: "g-kelvin", email, vouched });
        expect(back.location, email).toMatch(/^\/sign-in\?error=email_not_found/);
      }
    }
    expect(await ways("kate@example.com")).toEqual(["credential"]);
    expect(await rows("select 1 from held_sign_ins")).toHaveLength(0);
  });

  it("takes over one with no way in that no identity provider made: somebody did", async () => {
    const userId = await withPassword();
    await admin.query("delete from accounts");
    await key(userId, "made");
    const token = await hold("google");
    expect(await made.held.view(token)).toMatchObject({
      account: { hasPassword: false, takeOver: { workspaces: ["W"] } },
    });
    expect(await made.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({
      ok: true,
      tookOver: { apiKeys: 1 },
    });
    expect(await sessions()).toBe(1);
  });

  it("gives an account an identity provider made a way in, and leaves what it made alone", async () => {
    // As a provider's first sign-in makes one (ADR 0064): no password, and never confirmed.
    const userId = await withPassword();
    await admin.query("delete from accounts");
    await admin.query("update users set made_by_provider = true");
    await key(userId, "made");
    const token = await hold("google");
    expect(await made.held.view(token)).toMatchObject({
      proven: true,
      account: { hasPassword: false, takeOver: null },
    });
    expect(await made.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({
      ok: true,
      tookOver: null,
    });
    expect(await ways()).toEqual(["google"]);
    expect(await rows("select 1 from api_keys where revoked_at is null")).toHaveLength(1);
  });

  it("runs out, and means nothing with any other token", async () => {
    await withPassword();
    const token = await hold("google");
    for (const junk of ["", "x", randomUUID(), token.slice(0, -1), `${token}a`]) {
      expect(await made.held.view(junk)).toBeNull();
      expect(await made.held.asOwner(junk, NOTHING, HEADERS)).toMatchObject({ reason: "expired" });
    }
    await admin.query(
      "update held_sign_ins set created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute'",
    );
    expect(await made.held.view(token)).toBeNull();
    expect(await made.held.withPassword(token, PASSWORD, HEADERS)).toMatchObject({
      reason: "expired",
    });
    expect(await made.held.asOwner(token, NOTHING, HEADERS)).toMatchObject({ reason: "expired" });
    // The next one sweeps it.
    await hold("google");
    expect(await rows("select 1 from held_sign_ins")).toHaveLength(1);
  });

  it("refuses as before when there's no page for it", async () => {
    await withPassword();
    const { heldSignInPath: _, ...rest } = config();
    const plain = createAuth(rest);
    try {
      const back = await trip(plain, "google", google);
      expect(back.location).toMatch(/^\/sign-in\?error=account_not_linked/);
      expect(await rows("select 1 from held_sign_ins")).toHaveLength(0);
    } finally {
      await plain.close();
    }
  });

  it("answers 404 to Better Auth's own ways of changing how someone signs in", async () => {
    await withPassword({ confirm: true });
    const res = await made.auth.api.signInEmail({
      body: { email: ADA, password: PASSWORD },
      asResponse: true,
    });
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    for (const path of [
      "/link-social",
      "/unlink-account",
      "/change-email",
      "/request-password-reset",
      "/reset-password",
      "/start-session",
      "/backcast-session/start-session",
    ]) {
      const answer = await made.auth.handler(
        new Request(`${BASE}/api/auth${path}`, {
          method: "POST",
          headers: { cookie, origin: BASE, "content-type": "application/json" },
          body: JSON.stringify({ provider: "google", userId: randomUUID() }),
        }),
      );
      expect(answer.status, path).toBe(404);
    }
  });

  /**
   * Changes the account while a sign-in is between its check and its session: the session's insert
   * waits for the account's row, as it would for lockAccount.
   */
  async function meanwhile<T>(start: () => Promise<T>, change: string): Promise<T> {
    const other = new pg.Client({ connectionString: db.url });
    await other.connect();
    try {
      await other.query("begin");
      await other.query("select 1 from users where email = $1 for update", [ADA]);
      const running = start();
      running.catch(() => undefined);
      for (;;) {
        const { rowCount } = await other.query(
          "select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
        );
        if (rowCount) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      await other.query(change);
      await other.query("delete from sessions");
      await other.query("commit");
      return await running;
    } finally {
      await other.end();
    }
  }

  it("gives no session to a sign-in whose password was changed while it was being checked", async () => {
    await withPassword();
    await expect(
      meanwhile(() => signIn(), "delete from accounts where provider_id = 'credential'"),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    expect(await sessions()).toBe(0);
  });

  it("nor to one whose provider was removed while it was coming back", async () => {
    await withPassword({ confirm: true });
    await trip(made, "google", google);
    const back = await meanwhile(
      () => trip(made, "google", google),
      "delete from accounts where provider_id = 'google'",
    );
    expect(back.location).toMatch(/\/sign-in\?error=please_restart_the_process$/);
    expect(await sessions()).toBe(0);
  });
});
