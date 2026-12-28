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
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
    expect(await provider(VICTIM, { userId, full: false })).toMatchObject({ why: "account" });
    expect(await provider(VICTIM, { userId, full: true })).toMatchObject({ kind: "in", userId });
    expect(await opens(userId)).toEqual({ role: "member", brands: ["Acorn", "Birch"] });
    expect((await user(VICTIM))?.email_verified).toBe(true);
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

  it("refuses one that's only half made, before its password is there", async () => {
    // Better Auth makes the user, then the password, in two steps.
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
        expect(await provider(VICTIM, { userId, full: true })).toMatchObject({ kind: "in" });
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
      const both = await provider(email, { userId: id, full: true });
      expect(both).toMatchObject({ kind: "refused", why: "invitation" });
      await expect(opens(id)).rejects.toThrow();
      // Nor as a new account, with the old one gone.
      await admin.query("delete from users where id = $1", [id]);
      expect(await provider(email)).toMatchObject({ kind: "refused", why: "invitation" });
    });
  }
});
