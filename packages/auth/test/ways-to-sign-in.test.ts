// Ways to sign in, changed by the person themselves (ADR 0065): only with a recent full sign-in, never
// the last one that works, and what each change ends.
import { randomUUID } from "node:crypto";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAuth, heldCookieName, type AccountChange } from "../src/index.ts";
import { BASE, cookiesIn, PROVIDERS, trip } from "./providers.ts";

const PASSWORD = "correct horse battery staple";
const NEW = "a different long password";
const ADA = "ada@example.com";
const SECRET = "a-test-only-secret-at-least-32-characters";

describe.runIf(adminUrl)("ways to sign in", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let made: ReturnType<typeof createAuth>;
  /** The same install with neither provider set up, and with addresses to be confirmed. */
  let bare: ReturnType<typeof createAuth>;
  let strict: ReturnType<typeof createAuth>;
  let told: AccountChange[] = [];
  const workspace = randomUUID();

  beforeAll(async () => {
    db = await migratedDatabase("backcast_ways");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    const shared = {
      systemDatabaseUrl: db.systemUrl,
      secret: SECRET,
      baseURL: BASE,
      allowSignUp: async () => true,
      heldSignInPath: "/sign-in/account",
      accountLog: async (workspaces: { id: string }[]) => ({
        on: new Set(workspaces.map((w) => w.id)),
        client: { ip: "203.0.113.9", userAgent: "agent" },
      }),
      onAccountChange: (change: AccountChange) => void told.push(change),
    };
    made = createAuth({ ...shared, socialProviders: PROVIDERS });
    bare = createAuth(shared);
    strict = createAuth({
      ...shared,
      socialProviders: PROVIDERS,
      emailVerification: { send: async () => undefined },
    });
  }, 120_000);
  afterAll(async () => {
    await Promise.all([made?.close(), bare?.close(), strict?.close()]);
    await admin?.end();
    await db?.drop();
  });

  let me = new Headers();
  let other = new Headers();
  const rows = async <T extends pg.QueryResultRow>(text: string) =>
    (await admin.query<T>(text)).rows;
  const providers = async () =>
    (await rows<{ provider_id: string }>("select provider_id from accounts order by 1")).map(
      (r) => r.provider_id,
    );
  const signIn = async (password = PASSWORD): Promise<Headers> => {
    const res = await made.auth.api.signInEmail({
      body: { email: ADA, password },
      asResponse: true,
    });
    if (!res.ok) throw new Error(`${res.status}`);
    const cookie = [...cookiesIn(res.headers)].map(([k, v]) => `${k}=${v}`).join("; ");
    return new Headers({ cookie });
  };
  const alive = async (headers: Headers) => (await made.auth.api.getSession({ headers })) !== null;

  beforeEach(async () => {
    for (const table of ["workspaces", "users", "verifications", "held_sign_ins"]) {
      await admin.query(`delete from ${table}`);
    }
    await made.signUpWithPassword({ name: "Ada", email: ADA, password: PASSWORD }, new Headers());
    await admin.query("delete from sessions");
    await admin.query("update users set email_verified = true");
    await admin.query(
      `insert into workspaces (id, name, slug) values ('${workspace}', 'W', 'ways-w')`,
    );
    await admin.query(
      `insert into memberships (workspace_id, user_id, role) select '${workspace}', id, 'member' from users`,
    );
    [me, other] = [await signIn(), await signIn()];
    told = [];
  });

  const google = { sub: "g-ada", email: ADA, vouched: true };
  /** Off to add a provider from the account page, and back as `claims`. */
  async function add(way: "google" | "microsoft", claims = google, headers = me) {
    const back = { callbackURL: "/account?added=1", errorCallbackURL: "/account" };
    // The state cookie the browser would carry, which `add` leaves to the framework.
    const asked = await made.ways.add(way, back, headers);
    if (!asked.ok) return asked;
    const state = new URL(asked.url).searchParams.get("state") ?? "";
    expect(state).not.toBe("");
    const res = await made.auth.api.linkSocialAccount({
      body: { provider: way, ...back },
      headers,
      asResponse: true,
    });
    return trip(made, way, claims, { start: res });
  }

  it("lists what's on, what's offered, and whether the sign-in is recent enough", async () => {
    expect(await made.ways.list(me)).toEqual({
      on: ["password"],
      offered: ["password", "google", "microsoft"],
      unvouched: [],
      recent: true,
    });
    expect(await bare.ways.list(me)).toMatchObject({ offered: ["password"] });
    await admin.query("update sessions set created_at = now() - interval '16 minutes'");
    expect(await made.ways.list(me)).toMatchObject({ recent: false });
    expect(await made.ways.list(new Headers())).toBeNull();
  });

  it("changes a password with the one there is, ending every sign-in for a new one", async () => {
    await admin.query("update sessions set created_at = now() - interval '5 minutes'");
    await admin.query(
      `insert into workspace_sessions (token_hash, workspace_id, user_id, host, sign_in_id, expires_at)
       select repeat('b', 64), '${workspace}', user_id, 'reports.a.example', id, now() + interval '1 day'
       from sessions`.replace("repeat('b', 64)", "encode(sha256(id::text::bytea), 'hex')"),
    );
    for (const wrong of [null, "", "not the password", "x".repeat(200)]) {
      expect(await made.ways.setPassword(NEW, wrong, me)).toEqual({
        ok: false,
        reason: "wrong_password",
      });
      expect(await made.ways.remove("password", wrong, me)).toMatchObject({
        reason: "wrong_password",
      });
    }
    expect([await alive(me), await alive(other)]).toEqual([true, true]);
    await made.resets.request(ADA);
    expect(await made.ways.setPassword(NEW, PASSWORD, me)).toEqual({
      ok: true,
      changed: true,
      removed: [],
    });
    // This browser has a new sign-in, as old as the one it replaces. Any copy of the old is dead, and
    // what was started from it on a workspace's own domain.
    expect([await alive(me), await alive(other)]).toEqual([false, false]);
    expect(
      await rows("select created_at < now() - interval '4 minutes' as old from sessions"),
    ).toEqual([{ old: true }]);
    expect(await rows("select 1 from workspace_sessions")).toHaveLength(0);
    await expect(signIn()).rejects.toThrow("401");
    await signIn(NEW);
    expect(await rows("select 1 from password_resets where ended_at is null")).toHaveLength(0);
    expect(told).toMatchObject([
      { type: "password_changed", way: "password", user: { email: ADA } },
    ]);
    expect(await rows("select action, summary, ip from audit_events")).toEqual([
      { action: "auth.password_changed", summary: "Changed their password.", ip: "203.0.113.9" },
    ]);
  });

  it("adds a first password, and ends nothing", async () => {
    await trip(made, "google", google);
    await admin.query("delete from accounts where provider_id = 'credential'");
    told = [];
    expect(await made.ways.setPassword(NEW, null, me)).toEqual({
      ok: true,
      changed: false,
      removed: [],
    });
    expect(await providers()).toEqual(["credential", "google"]);
    expect([await alive(me), await alive(other)]).toEqual([true, true]);
    expect(told).toMatchObject([{ type: "way_added", way: "password" }]);
    await signIn(NEW);
  });

  it("adds Google for the same address, and says so, but confirms nothing beside a password", async () => {
    await admin.query("update users set email_verified = false");
    expect(await add("google")).toMatchObject({ location: "/account?added=1" });
    expect(await providers()).toEqual(["credential", "google"]);
    expect(await rows("select email_verified from users")).toEqual([{ email_verified: false }]);
    expect([await alive(me), await alive(other)]).toEqual([true, true]);
    expect(told).toMatchObject([{ type: "way_added", way: "google" }]);
    expect(await made.ways.add("google", { callbackURL: "/", errorCallbackURL: "/" }, me)).toEqual({
      ok: false,
      reason: "no_change",
    });
  });

  it("adds nothing for another address, or someone else's Google", async () => {
    expect(await add("google", { ...google, email: "else@example.com" })).toMatchObject({
      location: expect.stringContaining("error=email_does_not_match"),
    });
    await admin.query("insert into users (id, email) values (gen_random_uuid(), 'bo@example.com')");
    await admin.query(
      `insert into accounts (user_id, account_id, provider_id)
       select id, 'g-ada', 'google' from users where email = 'bo@example.com'`,
    );
    expect(await add("google")).toMatchObject({
      location: expect.stringContaining("error=account_already_linked_to_different_user"),
    });
    expect(told).toEqual([]);
  });

  it("holds Microsoft that doesn't vouch for the address, for the password", async () => {
    const back = await add("microsoft", { sub: "ms-ada", email: ADA, vouched: false });
    if (!("cookies" in back)) throw new Error("not sent off");
    expect(back.location).toBe(`${BASE}/sign-in/account`);
    const token = back.cookies.get(heldCookieName(false)) ?? "";
    expect(await made.held.withPassword(token, PASSWORD, me)).toMatchObject({
      ok: true,
      returnPath: "/account?added=1",
    });
    expect(await providers()).toEqual(["credential", "microsoft"]);
    // The account page says what it is, and a new password takes it away.
    expect(await made.ways.list(me)).toMatchObject({ unvouched: ["microsoft"] });
    told = [];
    expect(await made.ways.setPassword(NEW, PASSWORD, me)).toMatchObject({
      removed: ["microsoft"],
    });
    expect(await providers()).toEqual(["credential"]);
    expect(told).toMatchObject([{ type: "password_changed", removed: ["microsoft"] }]);
  });

  it("logs no sign-in for the new cookie", async () => {
    const seen: string[] = [];
    const watched = createAuth({
      systemDatabaseUrl: db.systemUrl,
      secret: SECRET,
      baseURL: BASE,
      onSession: ({ type }) => seen.push(type),
    });
    try {
      expect(await watched.ways.setPassword(NEW, PASSWORD, me)).toMatchObject({ ok: true });
      expect(seen).toEqual([]);
    } finally {
      await watched.close();
    }
  });

  it("removes one, ending every other sign-in", async () => {
    await trip(made, "google", google);
    told = [];
    expect(await made.ways.remove("password", PASSWORD, me)).toMatchObject({ ok: true });
    expect(await providers()).toEqual(["google"]);
    expect([await alive(me), await alive(other)]).toEqual([false, false]);
    expect(await rows("select 1 from sessions")).toHaveLength(1);
    await expect(signIn()).rejects.toThrow("401");
    expect(told).toMatchObject([{ type: "way_removed", way: "password" }]);
  });

  /** Somebody's Microsoft account, joined with the password. */
  async function joinMicrosoft() {
    const back = await trip(made, "microsoft", { sub: "ms-x", email: ADA, vouched: false });
    const token = back.cookies.get(heldCookieName(false)) ?? "";
    expect(await made.held.withPassword(token, PASSWORD, new Headers())).toMatchObject({
      ok: true,
    });
  }

  it("takes a Microsoft account nobody vouched for with the password, so a new one can't leave it", async () => {
    await trip(made, "google", google);
    await joinMicrosoft();
    told = [];
    expect(await made.ways.remove("password", PASSWORD, me)).toEqual({
      ok: true,
      changed: false,
      removed: ["microsoft"],
    });
    expect(await providers()).toEqual(["google"]);
    expect(told).toMatchObject([{ type: "way_removed", way: "password", removed: ["microsoft"] }]);
  });

  it("keeps the password when only a Microsoft account nobody vouched for would be left", async () => {
    await joinMicrosoft();
    expect(await made.ways.remove("password", PASSWORD, me)).toEqual({
      ok: false,
      reason: "only_unvouched",
    });
    expect(await providers()).toEqual(["credential", "microsoft"]);
    expect(await alive(me)).toBe(true);
    // Google beside it, which this install doesn't offer, doesn't count either.
    await trip(made, "google", google);
    expect(await bare.ways.remove("password", PASSWORD, me)).toMatchObject({ ok: false });
    expect(await providers()).toEqual(["credential", "google", "microsoft"]);
  });

  for (const opened of [true, false]) {
    it(`ends a held sign-in whose mailed link was ${opened ? "" : "not yet "}opened, with a new password`, async () => {
      const back = await trip(made, "microsoft", { sub: "ms-x", email: ADA, vouched: false });
      const held = back.cookies.get(heldCookieName(false)) ?? "";
      const mail = await made.held.link(held);
      if (opened) expect(await made.held.followLink(held, mail?.link ?? "")).toBe(true);
      expect(await made.ways.setPassword(NEW, PASSWORD, me)).toMatchObject({ ok: true });
      expect(await made.held.followLink(held, mail?.link ?? "")).toBe(false);
      expect(await made.held.asOwner(held, new Set(), new Headers())).toMatchObject({
        reason: "expired",
      });
      expect(await providers()).toEqual(["credential"]);
    });
  }

  it("leaves the owner a link that works, whoever keeps changing the password", async () => {
    let password = PASSWORD;
    let mine = me;
    let sent = 0;
    const ask = async () => {
      const got = await made.resets.request(ADA);
      if (got && got !== "enough") sent++;
      return got && got !== "enough" ? got.token : null;
    };
    const outcomes: string[] = [];
    let owners: string | null = null;
    for (let i = 0; i < 8; i++) {
      // Whoever knows the password asks for all there are, then ends them.
      for (let n = 0; n < 5; n++) owners = (await ask()) ?? owners;
      const next = `another long password ${i}`;
      const done = await made.ways.setPassword(next, password, mine);
      outcomes.push(done.ok ? "ok" : done.reason);
      if (!done.ok) continue;
      password = next;
      mine = await signIn(password);
      // The owner asks again after each: there's always one on its way.
      const link = await ask();
      expect(link).not.toBeNull();
      expect(await made.resets.view(link ?? "")).toMatchObject({ email: ADA });
    }
    expect(outcomes).toEqual([...Array(4).fill("ok"), ...Array(4).fill("too_often")]);
    expect(sent).toBe(15);
    // Refused, nothing changed: still signed in, and the last link sent sets a new password.
    expect(await alive(mine)).toBe(true);
    expect(await made.resets.reset(owners ?? "", NEW, new Set(), new Headers())).toMatchObject({
      ok: true,
    });
    await signIn(NEW);
  });

  it("starts no new sign-in when a reset came in between", async () => {
    // As if the owner's reset had saved just as this browser's new sign-in was being made.
    await admin.query(
      `create function reset_meanwhile() returns trigger language plpgsql security definer as $$
       begin
         update accounts set password = 'set by a reset' where user_id = new.user_id;
         return new;
       end $$`,
    );
    await admin.query(
      "create trigger reset_meanwhile after insert on sessions for each row execute function reset_meanwhile()",
    );
    try {
      expect(await made.ways.setPassword(NEW, PASSWORD, me)).toMatchObject({ ok: true });
      expect(await rows("select 1 from sessions")).toHaveLength(0);
    } finally {
      await admin.query("drop trigger reset_meanwhile on sessions");
      await admin.query("drop function reset_meanwhile()");
    }
  });

  it("never removes the last one that works, however many ask at once", async () => {
    expect(await made.ways.remove("password", PASSWORD, me)).toEqual({
      ok: false,
      reason: "last_way",
    });
    await trip(made, "google", google);
    // Google is on the account, but this install doesn't offer it.
    expect(await bare.ways.remove("password", PASSWORD, me)).toEqual({
      ok: false,
      reason: "last_way",
    });
    // The password is there, but wouldn't work until the address is confirmed.
    await admin.query("update users set email_verified = false");
    expect(await strict.ways.remove("google", null, me)).toEqual({ ok: false, reason: "last_way" });
    await admin.query("update users set email_verified = true");
    const both = await Promise.all([
      made.ways.remove("password", PASSWORD, me),
      made.ways.remove("google", null, me),
    ]);
    expect(both.filter((o) => o.ok)).toHaveLength(1);
    expect(await providers()).toHaveLength(1);
  });

  it("changes nothing without a recent full sign-in", async () => {
    const all = (headers: Headers) =>
      Promise.all([
        made.ways.setPassword(NEW, PASSWORD, headers),
        made.ways.remove("password", PASSWORD, headers),
        made.ways.add("google", { callbackURL: "/", errorCallbackURL: "/" }, headers),
      ]);
    for (const nobody of [
      new Headers(),
      new Headers({ cookie: "better-auth.session_token=made-up" }),
      // A session held to one workspace is another cookie, which none of this reads (ADR 0063, 0064).
      new Headers({ cookie: `backcast-session=${"a".repeat(43)}` }),
    ]) {
      expect(await all(nobody)).toEqual(Array(3).fill({ ok: false, reason: "signed_out" }));
    }
    await admin.query("update sessions set created_at = now() - interval '16 minutes'");
    expect(await all(me)).toEqual(Array(3).fill({ ok: false, reason: "not_recent" }));
    await signIn();
    expect(await providers()).toEqual(["credential"]);
  });

  it("does nothing for a sign-in that a reset has just ended", async () => {
    await trip(made, "google", google);
    const hold = new pg.Client({ connectionString: db.url });
    await hold.connect();
    try {
      await hold.query("begin");
      await hold.query("select 1 from users where email = $1 for update", [ADA]);
      const asked = made.ways.remove("google", null, me);
      for (;;) {
        const { rowCount } = await hold.query(
          "select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
        );
        if (rowCount) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      await hold.query("delete from sessions");
      await hold.query("commit");
      expect(await asked).toEqual({ ok: false, reason: "signed_out" });
    } finally {
      await hold.end();
    }
    expect(await providers()).toEqual(["credential", "google"]);
  });

  it("refuses a password that's too short or too long, and a provider not offered", async () => {
    expect(await made.ways.setPassword("short", PASSWORD, me)).toEqual({
      ok: false,
      reason: "too_short",
    });
    expect(await made.ways.setPassword("x".repeat(129), PASSWORD, me)).toMatchObject({
      reason: "too_long",
    });
    expect(await bare.ways.add("google", { callbackURL: "/", errorCallbackURL: "/" }, me)).toEqual({
      ok: false,
      reason: "not_offered",
    });
  });
});
