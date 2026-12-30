// Signing in through a workspace's identity provider (ADR 0064), from asking it to the session, with
// a provider that signs real answers and can be told to sign anything. Against Postgres.
import { randomUUID } from "node:crypto";
import {
  assertionXml,
  encode,
  makeKeys,
  responseXml,
  sign,
  type AssertionFields,
} from "@backcast/auth/test-idp";
import {
  connect,
  createInvitation,
  hashToken,
  listAuditEvents,
  newToken,
  removeMember,
  ssoServiceProvider,
  ssoServices,
  systemDatabase,
  type Connection,
  type InvitationRole,
  type SsoProvider,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import type { BackcastPlugin, HostSsoProvider } from "@backcast/plugin-api";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setCustomHosts } from "../lib/custom-host.ts";
import { finishHandoff, handoffTarget, startHandoff } from "../lib/handoff.ts";
import { onwardUrl } from "../lib/handoff-paths.ts";
import { setSsoOn } from "../lib/sso-on.ts";
import { askProvider, ssoProviderFor, takeAnswer } from "../lib/sso.ts";

const plugins = vi.hoisted((): BackcastPlugin[] => []);
let providerFor: (email: string) => unknown = () => null;
vi.mock("@backcast/plugins", () => ({ plugins }));
plugins.push({
  name: "@example/sso",
  services: { sso: { providerFor: (email) => providerFor(email) as HostSsoProvider | null } },
});

const APP = "https://app.example.com";
const IDP = "https://idp.customer.example";
const keys = makeKeys();
const [A, B] = [randomUUID(), randomUUID()];
const [ada, owner] = [randomUUID(), randomUUID()];
const NEEDS_INVITATION = "/auth/sso/refused?why=invitation";

describe.runIf(adminUrl)("signing in through a provider", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let conn: Connection;
  let system: SystemDatabase;
  let provider: SsoProvider;
  let logging: boolean;
  let mayMake: ReturnType<typeof vi.fn<(email: string) => Promise<boolean>>>;
  const logged = vi.fn();
  const state = newToken();
  const audit = {
    system: async (id: string) =>
      logging ? { workspaceId: id, actor: { kind: "system" as const } } : null,
  };
  const services = () => ssoServices(() => system, audit.system, "@example/sso", process.env);
  const register = async (workspaceId: string, domains: string[], over = {}) => {
    const { providerId } = await services().register({
      workspaceId,
      entityId: IDP,
      ssoUrl: `${IDP}/sso`,
      certificate: keys.certificate,
      domains,
      defaultRole: "member",
      ...over,
    });
    const found = await system.sso.byId(providerId);
    if (!found) throw new Error("not registered");
    return found;
  };

  /** Asks the provider, and returns the request's id as the provider would read it. */
  const ask = async (to = provider, back = {}, held = state) => {
    const url = new URL(
      await askProvider(to, held, { host: null, next: "/b/1?x=1", ...back }, system),
    );
    expect(url.origin).toBe(IDP);
    expect(url.searchParams.has("RelayState")).toBe(false);
    const { rows } = await admin.query<{ id: string }>(
      "select id from sso_requests order by created_at desc limit 1",
    );
    return rows[0]?.id ?? "";
  };
  const signed = (requestId: string, over: Partial<AssertionFields> = {}, to = provider) => {
    const sp = ssoServiceProvider(to.id);
    return responseXml(
      sign(
        assertionXml({
          issuer: IDP,
          audience: sp.entityId,
          recipient: sp.acsUrl,
          inResponseTo: requestId,
          ...over,
        }),
        keys,
      ),
    );
  };
  /** The provider's form, posted by the browser from the provider's page: no cookies of ours. */
  const answer = (xml: string, to = provider, extra: Record<string, string> = {}) =>
    takeAnswer(
      new Request(`${APP}/auth/sso/acs/${to.id}`, {
        method: "POST",
        body: new URLSearchParams({ SAMLResponse: encode(xml), ...extra }),
        headers: { "user-agent": "Test browser" },
      }),
      to.id,
      { system, audit, log: logged },
    );
  const location = (res: Response) => res.headers.get("location") ?? "";
  const tokenIn = (res: Response) => {
    expect(location(res)).toMatch(/^\/auth\/handoff#[A-Za-z0-9_-]{43}$/);
    return location(res).split("#")[1] ?? "";
  };
  const refused = async (res: Response, why?: RegExp) => {
    expect(res.status).toBe(303);
    expect(location(res)).toBe("/sign-in?error=sso_refused");
    expect(res.headers.getSetCookie()).toEqual([]);
    if (why) expect(logged.mock.lastCall?.[1]).toMatchObject({ why: expect.stringMatching(why) });
    expect((await admin.query("select 1 from session_handoffs")).rowCount).toBe(0);
  };
  /** The full sign-in the browser has beside it, and whether it was ended. */
  let there: { userId: string; own: boolean; sessionId: string } | null;
  const signedIn = async (userId: string) => {
    const { rows } = await admin.query<{ id: string }>(
      `insert into sessions (user_id, token, expires_at)
       values ($1, gen_random_uuid(), now() + interval '1 day') returning id`,
      [userId],
    );
    return { userId, own: true, sessionId: rows[0]?.id ?? "" };
  };
  const signOut = vi.fn(async () => ["backcast-shared.session_token=; Max-Age=0"]);
  const finish = (
    token: string,
    { host = "app.example.com", held = state, switching = false, session = "" } = {},
  ) => {
    const body = `token=${token}${switching ? "&switch=1" : ""}`;
    return finishHandoff(
      new Request(`https://${host}/auth/handoff/finish`, {
        method: "POST",
        body,
        headers: {
          host,
          origin: `https://${host}`,
          cookie: `__Host-backcast-handoff=${held}${session ? `; __Host-backcast-workspace=${session}` : ""}`,
          "content-type": "application/x-www-form-urlencoded",
          "content-length": String(body.length),
        },
      }),
      {
        system,
        audit,
        sso: { signedIn: async () => there, signOut, newAccount: (email) => mayMake(email) },
      },
    );
  };
  const cookie = (res: Response) =>
    /^__Host-backcast-workspace=([^;]+)/.exec(res.headers.getSetCookie()[0] ?? "")?.[1] ?? "";
  const onShared = { host: "app.example.com", workspaceId: null };
  /** All of it, from asking to the browser's last step. */
  const through = async (email: string, to = provider, opts: Parameters<typeof finish>[1] = {}) =>
    finish(tokenIn(await answer(signed(await ask(to), { email }, to), to)), opts);
  const signIn = async (email: string, to = provider) => cookie(await through(email, to));
  const members = async (id: string) =>
    (
      await admin.query<{ email: string; role: string; all_brands: boolean }>(
        `select u.email, m.role, m.all_brands from memberships m join users u on u.id = m.user_id
         where m.workspace_id = $1 order by 1`,
        [id],
      )
    ).rows;
  const events = async (id: string) =>
    (await conn.tenant.withWorkspace(id, (tx) => listAuditEvents(tx))).events.reverse();

  beforeAll(async () => {
    vi.stubEnv("BACKCAST_BASE_URL", APP);
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    db = await migratedDatabase("backcast_web_sso");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl, { max: 5 });
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'sso-a'), ($2, 'B', 'sso-b')",
      [A, B],
    );
  }, 120_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    setSsoOn(false);
    setCustomHosts(undefined);
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    logging = false;
    there = null;
    signOut.mockClear();
    logged.mockReset();
    mayMake = vi.fn(async () => true);
    setSsoOn(true);
    setCustomHosts(undefined);
    await admin.query("delete from sso_providers");
    await admin.query("delete from audit_events");
    await admin.query("delete from invitations");
    await admin.query("delete from membership_departures");
    await admin.query("delete from users");
    // Ada has an account with a password, in both workspaces; B is nothing to do with her employer.
    await admin.query(
      `insert into users (id, email, name, email_verified)
       values ($1, 'ada@customer.example', 'Ada', true), ($2, 'owner@agency.example', 'Olive', true)`,
      [ada, owner],
    );
    await admin.query(
      `insert into accounts (user_id, account_id, provider_id, password)
       values ($1, $2, 'credential', 'hash')`,
      [ada, ada],
    );
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $3, 'admin'), ($2, $3, 'owner'), ($1, $4, 'owner')`,
      [A, B, ada, owner],
    );
    provider = await register(A, ["customer.example"]);
  });

  describe("someone with an account", () => {
    it("gets that workspace, keeps their role, and nothing of the account changes", async () => {
      const before = await admin.query("select * from users u join accounts a on a.user_id = u.id");
      const token = await signIn("Ada@Customer.example");
      const held = await system.workspaceSessions.active(token, onShared);
      expect(held).toMatchObject({ workspaceId: A, user: { id: ada }, providerId: provider.id });
      expect(await members(A)).toContainEqual({
        email: "ada@customer.example",
        role: "admin",
        all_brands: true,
      });
      const after = await admin.query("select * from users u join accounts a on a.user_id = u.id");
      expect(after.rows).toEqual(before.rows);
      // No full sign-in was made, on any path: Better Auth has no session for her at all.
      expect((await admin.query("select 1 from sessions")).rowCount).toBe(0);
      expect(mayMake).not.toHaveBeenCalled();
    });

    it("never gets another workspace of hers by it", async () => {
      const token = await signIn("ada@customer.example");
      const b = { host: "sso-b.example.com", workspaceId: B };
      expect(await system.workspaceSessions.active(token, b)).toBeNull();
      const held = await system.workspaceSessions.active(token, onShared);
      const from = { userId: ada, heldId: held?.sessionId ?? "", host: b.host, workspaceId: B };
      expect(await system.workspaceSessions.handOff(from, hashToken(state), "/")).toBeNull();
    });
  });

  describe("someone new", () => {
    it("gets an account with no password, and the default role with every brand", async () => {
      logging = true;
      const token = await signIn("new@customer.example");
      const held = await system.workspaceSessions.active(token, onShared);
      expect(held?.user.email).toBe("new@customer.example");
      expect(await members(A)).toContainEqual({
        email: "new@customer.example",
        role: "member",
        all_brands: true,
      });
      const { rows } = await admin.query(
        `select u.email_verified, a.id from users u left join accounts a on a.user_id = u.id
         where u.email = 'new@customer.example'`,
      );
      // Unconfirmed, so Google or Microsoft can't join it later on the provider's word.
      expect(rows).toEqual([{ email_verified: false, id: null }]);
      expect((await events(A)).map((e) => [e.action, e.actor.kind, e.userAgent])).toEqual([
        ["member.joined", "user", null],
        ["auth.sso_signed_in", "user", null],
      ]);
      expect(await events(B)).toEqual([]);
      // Again: the same account, and no second joining.
      await signIn("new@customer.example");
      expect(await members(A)).toHaveLength(3);
      expect((await events(A)).filter((e) => e.action === "member.joined")).toHaveLength(1);
    });

    it("isn't made when the install's sign-up rule says no", async () => {
      mayMake.mockResolvedValue(false);
      await refused(await through("new@customer.example"));
      expect(mayMake).toHaveBeenCalledWith("new@customer.example");
      expect(await members(A)).toHaveLength(2);
    });

    it("becomes an admin only where the provider says so, and is made once by two at once", async () => {
      provider = await register(A, ["admins.example"], { defaultRole: "admin" });
      const [one, two] = [await ask(), await ask()];
      const email = "new@admins.example";
      const both = await Promise.all([one, two].map((id) => answer(signed(id, { email }))));
      const done = await Promise.all(both.map((res) => finish(tokenIn(res))));
      for (const res of done) expect(cookie(res)).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect((await members(A)).filter((m) => m.email === email)).toEqual([
        { email, role: "admin", all_brands: true },
      ]);
    });
  });

  describe("someone who may not just join", () => {
    const invite = (role: InvitationRole, brandIds: string[] | null) =>
      conn.tenant.withWorkspace(A, (tx) =>
        createInvitation(tx, {
          workspaceId: A,
          email: "bo@customer.example",
          role,
          brandIds,
          invitedBy: owner,
        }),
      );
    const brand = randomUUID();
    beforeAll(async () => {
      await admin.query(
        `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
         values ($1, $2, 'Acorn', 'UTC', 'USD'), ($1, $3, 'Birch', 'UTC', 'USD')`,
        [A, brand, randomUUID()],
      );
    });
    const access = async () =>
      (
        await admin.query(
          `select m.role, m.all_brands, array_agg(b.brand_id) filter (where b.brand_id is not null) as brands
           from memberships m join users u on u.id = m.user_id
           left join membership_brands b on b.workspace_id = m.workspace_id and b.user_id = m.user_id
           where m.workspace_id = $1 and u.email = 'bo@customer.example' group by 1, 2`,
          [A],
        )
      ).rows;

    for (const role of ["member", "client"] as const) {
      it(`joins by an open invitation as a ${role}, with its brands, not the provider's role`, async () => {
        logging = true;
        await invite(role, [brand]);
        expect(await signIn("bo@customer.example")).not.toBe("");
        expect(await access()).toEqual([{ role, all_brands: false, brands: [brand] }]);
        const { rows } = await admin.query(
          "select accepted_at is not null as accepted, accepted_by is not null as by from invitations",
        );
        expect(rows).toEqual([{ accepted: true, by: true }]);
        expect((await events(A)).map((e) => e.action).slice(-2)).toEqual([
          "member.joined",
          "auth.sso_signed_in",
        ]);
      });
    }

    it("isn't given more for waiting until an invitation runs out", async () => {
      logging = true;
      await invite("client", [brand]);
      await admin.query(
        "update invitations set created_at = now() - interval '8 days', expires_at = now() - interval '1 day'",
      );
      const res = await through("bo@customer.example");
      expect(location(res)).toBe(NEEDS_INVITATION);
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(await access()).toEqual([]);
      expect((await events(A)).at(-1)?.action).toBe("auth.sso_refused");
    });

    it("comes back after leaving by a new invitation, and by nothing else", async () => {
      await signIn("bo@customer.example");
      const [bo] = (
        await admin.query<{ id: string }>(
          "select id from users where email = 'bo@customer.example'",
        )
      ).rows;
      await conn.tenant.withWorkspace(A, (tx) => removeMember(tx, bo?.id ?? ""));
      expect(location(await through("bo@customer.example"))).toBe(NEEDS_INVITATION);
      // It's this workspace they left: another's provider takes them as ever.
      const departures = "select workspace_id, email from membership_departures";
      expect((await admin.query(departures)).rows).toEqual([
        { workspace_id: A, email: "bo@customer.example" },
      ]);
      await invite("member", [brand]);
      expect(await signIn("bo@customer.example")).not.toBe("");
      expect(await access()).toEqual([{ role: "member", all_brands: false, brands: [brand] }]);
      expect((await admin.query(departures)).rows).toEqual([]);
    });

    it("signs in to an account they made themselves first, and then joins by the same way in", async () => {
      const bo = randomUUID();
      await admin.query("insert into users (id, email) values ($1, 'bo@customer.example')", [bo]);
      await admin.query(
        `insert into accounts (user_id, account_id, provider_id, password)
         values ($1, $2, 'credential', 'hash')`,
        [bo, bo],
      );
      // Even invited: whoever made the account isn't shown to be who was invited.
      await invite("member", [brand]);
      const to = new URL(location(await through("bo@customer.example")), APP);
      expect([to.pathname, to.searchParams.get("why")]).toEqual(["/auth/sso/refused", "account"]);
      expect(await access()).toEqual([]);
      // Back to the provider after, for the same page of the same workspace.
      const again = new URL(to.searchParams.get("next") ?? "", APP);
      expect(again.pathname).toBe("/auth/sso/start");
      expect(Object.fromEntries(again.searchParams)).toEqual({
        workspace: "sso-a",
        host: "sso-a.example.com",
        next: "/b/1?x=1",
      });
      there = await signedIn(bo);
      expect(cookie(await through("bo@customer.example"))).not.toBe("");
      expect(await access()).toEqual([{ role: "member", all_brands: false, brands: [brand] }]);
      expect(signOut).not.toHaveBeenCalled();
    });
  });

  describe("a browser signed in as someone else", () => {
    const NEW = "new@customer.example";
    const switchIn = (res: Response) => {
      const [, hash, token] =
        /^\/auth\/handoff\?switch=([0-9a-f]{64})#([A-Za-z0-9_-]{43})$/.exec(location(res)) ?? [];
      expect(res.headers.getSetCookie()).toEqual([]);
      return { hash: hash ?? "", token: token ?? "" };
    };

    it("is asked first, and nothing happens until they say yes", async () => {
      there = await signedIn(owner);
      const { hash, token } = switchIn(await through(NEW));
      expect(signOut).not.toHaveBeenCalled();
      expect(await members(A)).toHaveLength(2);
      expect((await admin.query("select 1 from users where email = $1", [NEW])).rowCount).toBe(0);
      // The page can say who and where, to this browser alone.
      expect(await system.sso.waiting(hash, state)).toEqual({ email: NEW, workspaceName: "A" });
      expect(await system.sso.waiting(hash, newToken())).toBeNull();

      const done = await finish(token, { switching: true });
      expect(cookie(done)).not.toBe("");
      expect(signOut).toHaveBeenCalledOnce();
      expect(done.headers.getSetCookie().at(-1)).toContain("backcast-shared.session_token=;");
      expect(await members(A)).toHaveLength(3);
      // Once.
      expect(location(await finish(token, { switching: true }))).toBe("/auth/handoff?failed=1");
    });

    it("is asked again if they don't, and only in the browser that asked", async () => {
      there = await signedIn(owner);
      const first = switchIn(await through(NEW));
      const second = switchIn(await finish(first.token));
      expect(second.token).not.toBe(first.token);
      const other = await finish(second.token, { switching: true, held: newToken() });
      expect(location(other)).toBe("/auth/handoff?failed=1");
      expect(signOut).not.toHaveBeenCalled();
    });

    it("is asked when it's a provider that signed the other person in, too", async () => {
      const session = await signIn("ada@customer.example");
      switchIn(await through(NEW, provider, { session }));
      // Not for the same person again, nor with nobody there.
      expect(cookie(await through("ada@customer.example", provider, { session }))).not.toBe("");
      there = await signedIn(ada);
      expect(cookie(await through("ada@customer.example"))).not.toBe("");
      expect(signOut).not.toHaveBeenCalled();
    });

    it("is told of a refusal without being asked, and stays signed in", async () => {
      there = await signedIn(owner);
      await conn.tenant.withWorkspace(A, (tx) => removeMember(tx, ada));
      expect(location(await through("ada@customer.example"))).toBe(NEEDS_INVITATION);
      expect(signOut).not.toHaveBeenCalled();
    });
  });

  describe("a provider", () => {
    it("vouches for nobody outside its own domains", async () => {
      for (const email of [
        "owner@agency.example",
        "x@sub.customer.example",
        "x@notcustomer.example",
        "x@customer.example.evil.example",
      ]) {
        await refused(await answer(signed(await ask(), { email })), /isn't one it may give/);
      }
      // Not even one it had until a moment ago.
      const id = await ask();
      await register(A, ["other.example"], { providerId: provider.id });
      await refused(await answer(signed(id)));
    });

    it("can't answer for another, or be answered for with another's", async () => {
      const theirs = await register(B, ["b.example"]);
      // The same company's key and entity ID in both: only what we asked of whom tells them apart.
      const id = await ask(provider);
      await refused(await answer(signed(id, {}, theirs), theirs), /isn't ours/);
      await refused(await answer(signed(id), theirs), /audience/);
    });

    it("is gone with its sessions when it's removed or changed", async () => {
      const token = await signIn("ada@customer.example");
      expect(await system.workspaceSessions.active(token, onShared)).not.toBeNull();
      await register(A, ["customer.example"], { providerId: provider.id });
      expect(await system.workspaceSessions.active(token, onShared)).toBeNull();
      const again = await signIn("ada@customer.example");
      const waiting = await ask();
      await services().remove({ workspaceId: A, providerId: provider.id });
      expect(await system.workspaceSessions.active(again, onShared)).toBeNull();
      expect((await answer(signed(waiting))).status).toBe(404);
    });

    it("signs nobody in to a workspace scheduled for deletion", async () => {
      const id = await ask();
      const on = `update workspaces set delete_after = now() + interval '7 days',
        deletion_requested_at = now(), deletion_origin = 'host' where id = $1`;
      await admin.query(on, [A]);
      expect((await answer(signed(id))).status).toBe(404);
      await admin.query(
        `update workspaces set delete_after = null, deletion_requested_at = null,
           deletion_origin = null`,
      );
    });
  });

  describe("an answer", () => {
    it("works once, even two at once", async () => {
      const xml = signed(await ask());
      const both = await Promise.all([answer(xml), answer(xml)]);
      expect(both.filter((r) => location(r).startsWith("/auth/handoff#"))).toHaveLength(1);
      await admin.query("delete from session_handoffs");
      await refused(await answer(xml), /spent/);
    });

    it("must be to something we asked, lately", async () => {
      await refused(await answer(signed(`_${"0".repeat(40)}`)), /isn't ours/);
      await refused(await answer(signed("", { inResponseTo: null })), /answers no request/);
      const late = await ask();
      await admin.query("update sso_requests set expires_at = now()");
      await refused(await answer(signed(late)), /late/);
    });

    it("isn't spent by a forgery, so nobody can cancel someone else's sign-in", async () => {
      const id = await ask();
      const sp = ssoServiceProvider(provider.id);
      const forged = assertionXml({
        issuer: IDP,
        audience: sp.entityId,
        recipient: sp.acsUrl,
        inResponseTo: id,
      });
      await refused(await answer(responseXml(forged)), /Invalid signature/);
      tokenIn(await answer(signed(id)));
    });

    it("goes where we said when we asked, whatever RelayState says", async () => {
      const id = await ask(provider, { next: "https://evil.example/" });
      const res = await answer(signed(id), provider, { RelayState: "https://evil.example/" });
      const done = await finish(tokenIn(res));
      // To the workspace's own host, by way of the shared host's handoff.
      expect(location(done)).toBe(onwardUrl("/auth/start?host=sso-a.example.com&next=%2F"));
    });

    it("signs in only the browser that asked", async () => {
      // An attacker's own genuine answer, posted from a page the victim opens.
      const attackers = newToken();
      const id = await ask(provider, {}, attackers);
      const token = tokenIn(await answer(signed(id, { email: "mallory@customer.example" })));
      const res = await finish(token);
      expect(location(res)).toBe("/auth/handoff?failed=1");
      expect(res.headers.getSetCookie()).toEqual([]);
      expect((await admin.query("select 1 from workspace_sessions")).rowCount).toBe(0);
    });

    it("is one form field of a sensible size", async () => {
      const post = (body: BodyInit, headers = {}) =>
        takeAnswer(
          new Request(`${APP}/auth/sso/acs/${provider.id}`, { method: "POST", body, headers }),
          provider.id,
          { system, audit, log: logged },
        );
      await refused(await post(new URLSearchParams({ x: "1" })), /not one SAMLResponse/);
      const two = new URLSearchParams([
        ["SAMLResponse", "a"],
        ["SAMLResponse", "b"],
      ]);
      await refused(await post(two), /not one SAMLResponse/);
      await refused(await post("{}", { "content-type": "application/json" }), /not a form/);
      const big = new URLSearchParams({ SAMLResponse: "a".repeat(600_000) });
      await refused(await post(big), /too big/);
    });

    it("that's refused is logged without what it claimed, at most 20 an hour", async () => {
      logging = true;
      for (let i = 0; i < 22; i++) {
        await answer(signed(await ask(), { email: "secret@elsewhere.example" }));
      }
      const all = (await events(A)).filter((e) => e.action === "auth.sso_refused");
      expect(all).toHaveLength(20);
      expect(all.at(-1)?.summary).toMatch(/Later ones this hour aren't listed/);
      expect(all[0]).toMatchObject({
        actor: { userId: null, email: null },
        target: { label: IDP },
      });
      expect(JSON.stringify([all, logged.mock.calls])).not.toContain("secret@");
      expect(await events(B)).toEqual([]);
    });
  });

  describe("the session", () => {
    /** On from the shared host to another, as the browser goes. */
    const onward = async (shared: string, host: string) => {
      const held = await system.workspaceSessions.active(shared, onShared);
      const res = await startHandoff(
        new Request(`${APP}/auth/start?host=${host}&state=${hashToken(state)}&next=%2Fb%2F1`),
        {
          system,
          signIn: async (id) =>
            held?.workspaceId === id ? { userId: held.user.id, heldId: held.sessionId } : null,
        },
      );
      return res;
    };

    it("goes on to the workspace's own host, and ends everywhere at once", async () => {
      const shared = await signIn("ada@customer.example");
      const res = await onward(shared, "sso-a.example.com");
      const to = new URL(location(res));
      expect(to.origin).toBe("https://sso-a.example.com");
      const done = await finish(to.hash.slice(1), { host: "sso-a.example.com" });
      expect(location(done)).toBe("/b/1");
      const own = { host: "sso-a.example.com", workspaceId: A };
      const token = cookie(done);
      expect(await system.workspaceSessions.active(token, own)).toMatchObject({
        providerId: provider.id,
      });
      expect(await system.workspaceSessions.active(token, onShared)).toBeNull();
      // Signed out there: gone from the shared host too.
      expect(await system.workspaceSessions.end(token)).toEqual({ userId: ada });
      expect(await system.workspaceSessions.active(shared, onShared)).toBeNull();
      expect(await system.workspaceSessions.active(token, own)).toBeNull();
    });

    it("goes to the workspace's custom domain when that's where it began", async () => {
      const HOST = "reports.agency.example";
      const at = { host: HOST, origin: `https://${HOST}`, workspaceId: A, slug: "sso-a" };
      setCustomHosts({
        match: async (h) => (h === HOST ? at : null),
        originFor: async () => null,
      });
      const id = await ask(provider, { host: HOST });
      const done = await finish(tokenIn(await answer(signed(id))));
      expect(location(done)).toBe(onwardUrl(`/auth/start?host=${HOST}&next=%2Fb%2F1%3Fx%3D1`));
      const there = await onward(cookie(done), HOST);
      expect(new URL(location(there)).origin).toBe(`https://${HOST}`);
      // Another workspace's domain gets the usual address instead, and nothing of this session.
      const elsewhere = await register(B, ["b.example"]);
      const other = await ask(elsewhere, { host: HOST });
      const { rows } = await admin.query("select return_path from sso_requests where id = $1", [
        other,
      ]);
      expect(rows).toEqual([
        { return_path: "/auth/start?host=sso-b.example.com&next=%2Fb%2F1%3Fx%3D1" },
      ]);
    });

    it("goes to a page of the shared host's own when that's where it began, and nowhere unknown", async () => {
      const leadsTo = async (back: { host: string | null; next: string }) => {
        const id = await ask(provider, back);
        const { rows } = await admin.query<{ return_path: string }>(
          "select return_path from sso_requests where id = $1",
          [id],
        );
        return rows[0]?.return_path;
      };
      const own = (next: string) =>
        `/auth/start?host=sso-a.example.com&next=${encodeURIComponent(next)}`;
      expect(await leadsTo({ host: "app.example.com", next: "/account/plan?x=1" })).toBe(
        "/account/plan?x=1",
      );
      // A sign-in form's path is one of those.
      expect(await leadsTo(handoffTarget("/account/plan"))).toBe("/account/plan");
      // The front page is the workspace's, and so is a path nobody can place.
      expect(await leadsTo(handoffTarget("/"))).toBe(own("/"));
      expect(await leadsTo({ host: "app.example.com", next: "//evil.example" })).toBe(own("/"));
      expect(await leadsTo({ host: "gone.example", next: "/b/1" })).toBe(own("/b/1"));
    });

    it("isn't handed to another workspace's host", async () => {
      const res = await onward(await signIn("ada@customer.example"), "sso-b.example.com");
      expect(location(res)).toMatch(/^\/sign-in\?next=/);
    });

    it("ends when the person is removed, and the provider can't start another", async () => {
      const token = await signIn("ada@customer.example");
      // One answered and waiting as she's removed is no way round it.
      const waiting = tokenIn(await answer(signed(await ask())));
      await conn.tenant.withWorkspace(A, (tx) => removeMember(tx, ada));
      expect(await system.workspaceSessions.active(token, onShared)).toBeNull();
      expect(location(await finish(waiting))).toBe(NEEDS_INVITATION);
      expect(await members(A)).toHaveLength(1);
    });
  });

  describe("an address", () => {
    it("goes to the provider the host names for its domain, account or not", async () => {
      providerFor = (email) =>
        email.endsWith("@customer.example") ? { providerId: provider.id, workspaceId: A } : null;
      for (const email of ["ada@customer.example", "nobody-here@customer.example"]) {
        expect((await ssoProviderFor(email, system))?.id).toBe(provider.id);
      }
      expect(await ssoProviderFor("ada@elsewhere.example", system)).toBeNull();
    });

    it("goes to a password when the host is wrong, late or down", async () => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const good = { providerId: provider.id, workspaceId: A };
      for (const wrong of [
        () => ({ ...good, workspaceId: B }),
        () => ({ ...good, providerId: randomUUID() }),
        () => ({ ...good, providerId: "'; drop table users" }),
        () => "x",
        () => {
          throw new Error("down");
        },
      ]) {
        providerFor = wrong;
        expect(await ssoProviderFor("ada@customer.example", system)).toBeNull();
      }
      // A provider for another domain than the address's, as the host has it.
      providerFor = () => good;
      expect(await ssoProviderFor("ada@elsewhere.example", system)).toBeNull();
      errors.mockRestore();
    });
  });
});
