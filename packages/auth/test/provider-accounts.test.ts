// An identity provider's word against accounts people make themselves (ADR 0064), with the real sign-up
// and sign-in: it never lets whoever made an account first into the workspace, and nobody can add a
// way in to an account a provider made. And leaving a workspace holds, whatever the provider says.
import { randomUUID } from "node:crypto";
import {
  connect,
  hashToken,
  listBrands,
  newToken,
  removeMember,
  systemDatabase,
  withMember,
  type Connection,
  type SignedInThere,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "../src/index.ts";

const PASSWORD = "whoever-made-it-first-1";
const VICTIM = "victim@customer.example";
const HOST = "app.example.com";

describe.runIf(adminUrl)("a provider, and accounts it didn't make", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let conn: Connection;
  let system: SystemDatabase;
  let made: ReturnType<typeof createAuth>;
  const [W, OTHER] = [randomUUID(), randomUUID()];
  const [acorn, birch] = [randomUUID(), randomUUID()];
  const owner = randomUUID();
  const providers = { [W]: randomUUID(), [OTHER]: randomUUID() };

  /** A whole sign-in through a workspace's provider, for a browser signed in as `there`. */
  const provider = async (email: string, there: SignedInThere | null = null, workspaceId = W) => {
    const id = `_${randomUUID().replaceAll("-", "")}00000000`;
    const state = newToken();
    const providerId = providers[workspaceId] ?? "";
    const stateHash = hashToken(state);
    await system.sso.ask({ id, providerId, workspaceId, stateHash, returnPath: "/" });
    const answer = { requestId: id, email };
    const token = await system.sso.answered({ id: providerId, workspaceId }, answer, HOST);
    return system.sso.finish(token ?? "", state, {
      host: HOST,
      there,
      switching: false,
      newAccount: async () => true,
      log: async () => false,
      client: { ip: null, userAgent: null },
    });
  };
  const signUp = (email: string) =>
    made.signUpWithPassword({ name: "x", email, password: PASSWORD }, new Headers());
  /** Signs in with the password, and answers who that is. */
  const signIn = async (email: string): Promise<string> => {
    const res = await made.auth.api.signInEmail({
      body: { email, password: PASSWORD },
      headers: new Headers(),
      asResponse: true,
    });
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const session = await made.auth.api.getSession({ headers: new Headers({ cookie }) });
    return session?.user.id ?? "";
  };
  const opens = (userId: string, workspaceId = W) =>
    withMember(
      conn.tenant,
      userId,
      workspaceId,
      async (tx, role) => ({ role, brands: (await listBrands(tx)).map((b) => b.name).sort() }),
      { clients: "read" },
    );
  /** The browser is signed in as them: by themselves, or with `full` false through a provider or by staff. */
  const there = async (userId: string, full = true): Promise<SignedInThere> => {
    const { rows } = await admin.query<{ id: string }>(
      `insert into sessions (user_id, token, expires_at)
       values ($1, gen_random_uuid(), now() + interval '1 day') returning id`,
      [userId],
    );
    return { userId, full, sessionId: rows[0]?.id ?? "" };
  };
  const user = async (email: string) =>
    (
      await admin.query<{ id: string; email_verified: boolean }>(
        "select id, email_verified from users where email = $1",
        [email],
      )
    ).rows[0];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_auth_provider");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl, { max: 4 });
    made = createAuth({
      systemDatabaseUrl: db.systemUrl,
      secret: "a-test-only-secret-at-least-32-characters",
      baseURL: "http://localhost:3000",
      allowSignUp: async () => true,
    });
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'W', 'w'), ($2, 'Other', 'other')",
      [W, OTHER],
    );
    await admin.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'Acorn', 'UTC', 'USD'), ($1, $3, 'Birch', 'UTC', 'USD')`,
      [W, acorn, birch],
    );
    for (const [workspaceId, domain] of [
      [W, "customer.example"],
      [OTHER, "other.example"],
    ] as const) {
      // Straight to the table: what makes a registration good is sso-providers.test.ts's.
      await admin.query(
        `insert into sso_providers
           (id, workspace_id, registered_by, entity_id, sso_url, certificate, default_role)
         values ($1, $2, 'test', 'idp', 'https://idp.example/sso', 'unused', 'member')`,
        [providers[workspaceId], workspaceId],
      );
      await admin.query(
        "insert into sso_domains (domain, workspace_id, provider_id) values ($1, $2, $3)",
        [domain, workspaceId, providers[workspaceId]],
      );
    }
  }, 120_000);
  afterAll(async () => {
    await made?.close();
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    await admin.query("delete from membership_departures");
    await admin.query("delete from users");
    await admin.query("insert into users (id, email) values ($1, 'owner@customer.example')", [
      owner,
    ]);
    await admin.query(
      `insert into memberships (workspace_id, user_id, role) values ($1, $3, 'owner'), ($2, $3, 'owner')`,
      [W, OTHER, owner],
    );
  });

  it("doesn't join an account someone else made with that address first", async () => {
    await signUp(VICTIM);
    // The real person, through their employer's sign-in, on their own computer.
    expect(await provider(VICTIM)).toMatchObject({ kind: "refused", why: "account" });
    // Whoever made the account signs in to it as before, and it opens nothing.
    const attacker = await signIn(VICTIM);
    expect(attacker).toBe((await user(VICTIM))?.id);
    await expect(opens(attacker)).rejects.toThrow();
    expect((await user(VICTIM))?.email_verified).toBe(false);
    expect((await admin.query("select 1 from workspace_sessions")).rowCount).toBe(0);
  });

  it("joins it once the same browser has signed in to it too, and marks the address confirmed", async () => {
    await signUp(VICTIM);
    const userId = await signIn(VICTIM);
    // A session staff started as them, or one through a provider, isn't them showing it's theirs.
    expect(await provider(VICTIM, await there(userId, false))).toMatchObject({ why: "account" });
    expect(await provider(VICTIM, await there(userId))).toMatchObject({ kind: "in", userId });
    expect(await opens(userId)).toEqual({ role: "member", brands: ["Acorn", "Birch"] });
    expect((await user(VICTIM))?.email_verified).toBe(true);
  });

  it("doesn't take a sign-in that has ended meanwhile, or its account, as showing anything", async () => {
    await signUp(VICTIM);
    const userId = await signIn(VICTIM);
    const before = await there(userId);
    // A new password, set as the provider answered, ended it.
    await admin.query("delete from sessions where id = $1", [before.sessionId]);
    expect(await provider(VICTIM, before)).toMatchObject({ kind: "refused", why: "sign_in" });
    await admin.query("update sessions set expires_at = now()");
    const ranOut = await there(userId);
    await admin.query("update sessions set expires_at = now() where id = $1", [ranOut.sessionId]);
    expect(await provider(VICTIM, ranOut)).toMatchObject({ kind: "refused", why: "sign_in" });
    // Somebody else's session isn't theirs.
    await signUp("else@customer.example");
    const other = await there((await user("else@customer.example"))?.id ?? "");
    expect(await provider(VICTIM, { ...other, userId })).toMatchObject({ why: "sign_in" });
    expect((await user(VICTIM))?.email_verified).toBe(false);
    await expect(opens(userId)).rejects.toThrow();
  });

  /**
   * A provider's sign-in that joins someone, and a new password for the same account, at once: each holds
   * what the other wants. `ended` is stopped in the middle until the other has waited longer than
   * Postgres takes to look for a deadlock, so it's `ended` that finds one, and is ended.
   */
  async function collide(ended: "reset" | "sign-in") {
    await signUp(VICTIM);
    const userId = await signIn(VICTIM);
    await admin.query("update users set email_verified = true where id = $1", [userId]);
    const browser = await there(userId);
    const link = await made.resets.request(VICTIM);
    if (!link || link === "enough") throw new Error("no link");
    const waiting = async (count: number) => {
      const until = Date.now() + 10_000;
      for (;;) {
        const { rowCount } = await admin.query(
          "select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
        );
        if ((rowCount ?? 0) >= count) return;
        if (Date.now() > until) throw new Error("they never met");
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    const reset = () =>
      made.resets.reset(link.token, "the-owner's-new-one", new Set(), new Headers());
    const holds = new pg.Client({ connectionString: db.url });
    await holds.connect();
    try {
      await holds.query("begin");
      // A reset holds the account by the time it spends its link; a sign-in, the session by the time it
      // takes its turn with invitations to the address (lockInvitee).
      if (ended === "reset") await holds.query("select 1 from password_resets for update");
      else {
        await holds.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
          `invitee:${W}:${VICTIM}`,
        ]);
      }
      const first = ended === "reset" ? reset() : provider(VICTIM, browser);
      await waiting(1);
      const second = ended === "reset" ? provider(VICTIM, browser) : reset();
      const both = Promise.all([first, second]);
      // Whatever goes wrong before it's awaited is said there.
      both.catch(() => undefined);
      await waiting(2);
      await new Promise((r) => setTimeout(r, 1_500));
      await holds.query("commit");
      const [a, b] = await both;
      const left = await admin.query(
        "select user_id from workspace_sessions union all select user_id from sessions",
      );
      return ended === "reset" ? { reset: a, joined: b, left } : { reset: b, joined: a, left };
    } finally {
      await holds.end();
    }
  }

  it("sets the owner's new password when Postgres ends the reset to let a sign-in by", async () => {
    const { reset, joined, left } = await collide("reset");
    expect(joined).toMatchObject({ kind: "in" });
    expect(reset).toMatchObject({ ok: true });
    // And the sign-in that got by has ended with the rest.
    expect(left.rowCount).toBe(0);
  }, 30_000);

  it("refuses the sign-in when Postgres ends it to let the reset by", async () => {
    const { reset, joined, left } = await collide("sign-in");
    expect(reset).toMatchObject({ ok: true });
    expect(joined).toMatchObject({ kind: "refused", why: "sign_in" });
    expect(left.rowCount).toBe(0);
  }, 30_000);

  it("makes no new account for one deleted while the provider's answer was being finished", async () => {
    await signUp(VICTIM);
    const userId = await signIn(VICTIM);
    const asked = { id: `_${randomUUID().replaceAll("-", "")}00000000`, state: newToken() };
    const providerId = providers[W] ?? "";
    const at = { providerId, workspaceId: W, stateHash: hashToken(asked.state), returnPath: "/" };
    await system.sso.ask({ id: asked.id, ...at });
    const given = { requestId: asked.id, email: VICTIM };
    const token = await system.sso.answered({ id: providerId, workspaceId: W }, given, HOST);
    const newAccount = vi.fn(async () => true);
    const done = await system.sso.finish(token ?? "", asked.state, {
      host: HOST,
      there: null,
      switching: false,
      newAccount,
      // Asked after the address is looked up, and before anything is held.
      log: async () => {
        await admin.query("delete from users where id = $1", [userId]);
        return false;
      },
      client: { ip: null, userAgent: null },
    });
    expect(done).toMatchObject({ kind: "refused", why: "sign_in" });
    expect(newAccount).not.toHaveBeenCalled();
    expect(await user(VICTIM)).toBeUndefined();
  });

  it("doesn't join a confirmed account either: the address may have had another holder", async () => {
    await signUp(VICTIM);
    await admin.query("update users set email_verified = true where email = $1", [VICTIM]);
    expect(await provider(VICTIM)).toMatchObject({ kind: "refused", why: "account" });
    // The last holder's password still works, and opens nothing.
    const before = await signIn(VICTIM);
    await expect(opens(before)).rejects.toThrow();
    // In already, they get in as ever: nothing is given that wasn't.
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')",
      [W, before],
    );
    expect(await provider(VICTIM)).toMatchObject({ kind: "in", userId: before });
  });

  it("refuses one with no way in that no provider made", async () => {
    await admin.query("insert into users (id, email) values ($1, $2)", [randomUUID(), VICTIM]);
    expect(await provider(VICTIM)).toMatchObject({ kind: "refused", why: "account" });
  });

  it("makes accounts nobody can add a password to, and joins them again", async () => {
    expect(await provider(VICTIM)).toMatchObject({ kind: "in" });
    await expect(signUp(VICTIM)).rejects.toThrow();
    expect((await admin.query("select 1 from accounts")).rowCount).toBe(0);
    expect(await signIn(VICTIM)).toBe("");
    expect(await provider(VICTIM)).toMatchObject({ kind: "in" });
  });

  // Resetting a password, or adding a way to sign in, can give one to an account a provider made.
  for (const kind of ["credential", "google"]) {
    for (const confirmed of [true, false]) {
      it(`stops at one a provider made that has since been given a way in (${kind}, address ${confirmed ? "" : "not "}confirmed)`, async () => {
        const first = await provider(VICTIM);
        if (first.kind !== "in") throw new Error("not signed in");
        const { userId } = first;
        // As if they'd never been in this workspace: another's provider made the account.
        const forget = () => admin.query("delete from memberships where user_id = $1", [userId]);
        await forget();
        expect(await provider(VICTIM)).toMatchObject({ kind: "in" });
        await forget();
        await admin.query(
          "insert into accounts (user_id, account_id, provider_id, password) values ($1, 'a', $2, $3)",
          [userId, kind, kind === "credential" ? "hash" : null],
        );
        await admin.query("update users set email_verified = $2 where id = $1", [
          userId,
          confirmed,
        ]);
        expect(await provider(VICTIM)).toMatchObject({ kind: "refused", why: "account" });
        await expect(opens(userId)).rejects.toThrow();
        // Signed in to it in the same browser, it's theirs.
        expect(await provider(VICTIM, await there(userId))).toMatchObject({ kind: "in" });
      });
    }
  }

  it("keeps two workspaces' providers apart on one account", async () => {
    // One address both can vouch for in turn: a domain is one provider's, so it has to move.
    const first = await provider(VICTIM);
    if (first.kind !== "in") throw new Error("not signed in");
    await admin.query("delete from sso_domains");
    await admin.query(
      `insert into sso_domains (domain, workspace_id, provider_id)
       values ('customer.example', $1, $2), ('other.example', $1, $2)`,
      [OTHER, providers[OTHER]],
    );
    try {
      const second = await provider(VICTIM, null, OTHER);
      if (second.kind !== "in") throw new Error("not signed in");
      expect(second.userId).toBe(first.userId);
      // Each one's session opens its own workspace, on the one host that serves both, and can't be
      // handed on to the other.
      const at = { host: HOST, workspaceId: null };
      for (const [token, own, not] of [
        [first.token, W, OTHER],
        [second.token, OTHER, W],
      ] as const) {
        const held = await system.workspaceSessions.active(token, at);
        expect(held?.workspaceId).toBe(own);
        const there = { host: HOST, workspaceId: not };
        expect(await system.workspaceSessions.active(token, there)).toBeNull();
        const from = { ...there, userId: held?.user.id ?? "", heldId: held?.sessionId ?? "" };
        expect(await system.workspaceSessions.handOff(from, hashToken(newToken()), "/")).toBeNull();
      }
      // The first can vouch for nobody in a domain it lost, and neither made a full sign-in.
      expect(await provider(VICTIM, null, W)).toEqual({ kind: "none" });
      expect((await admin.query("select 1 from sessions")).rowCount).toBe(0);
    } finally {
      await admin.query("delete from sso_domains");
      await admin.query(
        `insert into sso_domains (domain, workspace_id, provider_id)
         values ('customer.example', $1, $2), ('other.example', $3, $4)`,
        [W, providers[W], OTHER, providers[OTHER]],
      );
    }
  });

  for (const role of ["member", "client"] as const) {
    it(`gives a ${role} held to one brand no more by leaving and coming back`, async () => {
      const id = randomUUID();
      const email = `${role}@customer.example`;
      await admin.query("insert into users (id, email) values ($1, $2)", [id, email]);
      await admin.query(
        `insert into memberships (workspace_id, user_id, role, all_brands) values ($1, $2, $3, false)`,
        [W, id, role],
      );
      await admin.query(
        "insert into membership_brands (workspace_id, user_id, brand_id) values ($1, $2, $3)",
        [W, id, acorn],
      );
      // In already, they get in as they are.
      expect(await provider(email)).toMatchObject({ kind: "in" });
      expect(await opens(id)).toEqual({ role, brands: ["Acorn"] });
      // They leave, as themselves.
      await withMember(conn.tenant, id, W, (tx) => removeMember(tx, id), { clients: "write" });
      expect(await provider(email)).toMatchObject({ kind: "refused", why: "invitation" });
      // Nor signed in to the account as well.
      const both = await provider(email, await there(id));
      expect(both).toMatchObject({ kind: "refused", why: "invitation" });
      await expect(opens(id)).rejects.toThrow();
      // Nor as a new account, with the old one gone.
      await admin.query("delete from users where id = $1", [id]);
      expect(await provider(email)).toMatchObject({ kind: "refused", why: "invitation" });
    });
  }
});
