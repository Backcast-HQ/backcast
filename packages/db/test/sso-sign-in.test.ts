// What an identity provider's sign-in may give someone who isn't in the workspace (ADR 0064): what
// their latest invitation says, whatever became of it and whoever is changing it that moment. And how
// long an answer can be used. With real sign-ups beside it: packages/auth/test/provider-accounts.test.ts.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connect,
  createInvitation,
  hashToken,
  newToken,
  reissueInvitation,
  removeMember,
  revokeInvitation,
  setMemberAccess,
  systemDatabase,
  withMember,
  type Connection,
  type ScopedTx,
  type SignedInThere,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const HOST = "app.example.com";
const EMAIL = "bo@customer.example";
const RAN_OUT =
  "update invitations set created_at = now() - interval '30 days', expires_at = now() - interval '1 day'";

describe.runIf(adminUrl)("finishing a provider's sign-in", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let conn: Connection;
  let system: SystemDatabase;
  const [A, B] = [randomUUID(), randomUUID()];
  const providers = { [A]: randomUUID(), [B]: randomUUID() };
  const [owner, sender] = [randomUUID(), randomUUID()];
  const [acorn, birch] = [randomUUID(), randomUUID()];

  type Answer = { token: string; state: string };
  const answer = async (email = EMAIL, workspaceId = A): Promise<Answer> => {
    const id = `_${randomUUID().replaceAll("-", "")}00000000`;
    const state = newToken();
    const providerId = providers[workspaceId] ?? "";
    const stateHash = hashToken(state);
    await system.sso.ask({ id, providerId, workspaceId, stateHash, returnPath: "/" });
    const given = { requestId: id, email };
    const token = await system.sso.answered({ id: providerId, workspaceId }, given, HOST);
    return { token: token ?? "", state };
  };
  const finish = ({ token, state }: Answer, there: SignedInThere | null = null, yes = false) =>
    system.sso.finish(token, state, {
      host: HOST,
      there,
      switching: yes,
      newAccount: async () => true,
      log: async () => false,
      client: { ip: null, userAgent: null },
    });
  const as = <T>(who: string, fn: (tx: ScopedTx) => Promise<T>) =>
    withMember(conn.tenant, who, A, fn);
  const invite = (brandIds: string[] | null, by = sender) =>
    as(by, (tx) => makeInvitation(tx, brandIds, by));
  const makeInvitation = (tx: ScopedTx, brandIds: string[] | null, by = sender) =>
    createInvitation(tx, {
      workspaceId: A,
      email: EMAIL,
      role: "member",
      brandIds,
      invitedBy: by,
    });
  const access = async () =>
    (
      await admin.query(
        `select m.role, m.all_brands,
           coalesce(array_agg(b.brand_id) filter (where b.brand_id is not null), '{}') as brands
         from memberships m join users u on u.id = m.user_id
         left join membership_brands b on b.workspace_id = m.workspace_id and b.user_id = m.user_id
         where m.workspace_id = $1 and u.email = $2 group by 1, 2`,
        [A, EMAIL],
      )
    ).rows;
  const refused = { kind: "refused", why: "invitation" };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_sso_sign_in");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl, { max: 6 });
    system = systemDatabase(db.systemUrl, { max: 6 });
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'fin-a'), ($2, 'B', 'fin-b')",
      [A, B],
    );
    await admin.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'Acorn', 'UTC', 'USD'), ($1, $3, 'Birch', 'UTC', 'USD')`,
      [A, acorn, birch],
    );
    for (const id of [A, B]) {
      await admin.query(
        `insert into sso_providers
           (id, workspace_id, registered_by, entity_id, sso_url, certificate, default_role)
         values ($1, $2, 'test', 'idp', 'https://idp.example/sso', 'unused', 'member')`,
        [providers[id], id],
      );
    }
    await admin.query(
      `insert into sso_domains (domain, workspace_id, provider_id)
       values ('customer.example', $1, $2), ('b.example', $3, $4)`,
      [A, providers[A], B, providers[B]],
    );
  }, 120_000);
  afterAll(async () => {
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    await admin.query("delete from session_handoffs");
    await admin.query("delete from membership_departures");
    await admin.query("delete from invitations");
    await admin.query("delete from users");
    await admin.query(
      "insert into users (id, email) values ($1, 'owner@customer.example'), ($2, 'sender@customer.example')",
      [owner, sender],
    );
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'admin')",
      [A, owner, sender],
    );
  });

  it("gives the default role, and every brand, only to someone never invited", async () => {
    expect(await finish(await answer())).toMatchObject({ kind: "in" });
    expect(await access()).toEqual([{ role: "member", all_brands: true, brands: [] }]);
  });

  describe("someone whose invitation to one brand is no more", () => {
    for (const [how, change] of [
      ["its sender left", () => as(sender, (tx) => removeMember(tx, sender))],
      ["its sender was removed", () => as(owner, (tx) => removeMember(tx, sender))],
      [
        "its sender may no longer invite",
        () => as(owner, (tx) => setMemberAccess(tx, sender, { role: "member", brandIds: null })),
      ],
      ["it ran out", () => admin.query(RAN_OUT)],
    ] as const) {
      it(`is refused when ${how}, and given nothing more`, async () => {
        await invite([acorn]);
        await change();
        expect(await finish(await answer())).toMatchObject(refused);
        expect(await access()).toEqual([]);
        // A new one is what they get, from whoever sends it.
        await invite([birch], owner);
        expect(await finish(await answer())).toMatchObject({ kind: "in" });
        expect(await access()).toEqual([{ role: "member", all_brands: false, brands: [birch] }]);
      });
    }

    it("is refused when it was withdrawn", async () => {
      const { id } = await invite([acorn]);
      await as(owner, (tx) => revokeInvitation(tx, id));
      expect(await finish(await answer())).toMatchObject(refused);
      expect(await access()).toEqual([]);
    });

    it("goes by the open one, whatever a server's clock said of the one before", async () => {
      await invite([acorn]);
      await admin.query("update invitations set created_at = now() + interval '1 hour'");
      await invite([birch]);
      expect(await finish(await answer())).toMatchObject({ kind: "in" });
      expect(await access()).toEqual([{ role: "member", all_brands: false, brands: [birch] }]);
    });

    it("is refused after they'd accepted it and left, even with no word of their leaving", async () => {
      await invite([acorn]);
      const joined = await finish(await answer());
      if (joined.kind !== "in") throw new Error("not signed in");
      await as(owner, (tx) => removeMember(tx, joined.userId));
      // As someone who left before migration 0128.
      await admin.query("delete from membership_departures");
      expect(await finish(await answer())).toMatchObject(refused);
    });

    it("is another workspace's business alone", async () => {
      await admin.query("update sso_domains set workspace_id = $1, provider_id = $2", [
        B,
        providers[B],
      ]);
      try {
        await invite([acorn]);
        await admin.query("update invitations set revoked_at = now()");
        expect(await finish(await answer(EMAIL, B))).toMatchObject({ kind: "in" });
      } finally {
        await admin.query(
          "update sso_domains set workspace_id = $1, provider_id = $2 where domain = 'customer.example'",
          [A, providers[A]],
        );
      }
    });
  });

  describe("someone being invited as they sign in", () => {
    /** Holds a change open until the sign-in is waiting for it, then lets both finish. */
    const during = async (change: (tx: ScopedTx) => Promise<unknown>) => {
      const given = await answer();
      let signingIn: ReturnType<typeof finish> | undefined;
      let done = false;
      await as(owner, async (tx) => {
        await change(tx);
        signingIn = finish(given).finally(() => (done = true));
        // It waits: until it's stuck on a lock, or, without one, has gone ahead and finished.
        for (let i = 0; i < 200 && !done; i++) {
          const { rowCount } = await admin.query(
            `select 1 from pg_stat_activity
             where datname = current_database() and wait_event_type = 'Lock'`,
          );
          if (rowCount) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        expect(done, "signed in before the invitation was made").toBe(false);
      });
      return signingIn;
    };
    const birchOnly = [{ role: "member", all_brands: false, brands: [birch] }];

    it("gets the first invitation there is to them", async () => {
      expect(await during((tx) => makeInvitation(tx, [birch], owner))).toMatchObject({
        kind: "in",
      });
      expect(await access()).toEqual(birchOnly);
    });

    it("gets the one that replaces another", async () => {
      await invite([acorn]);
      expect(await during((tx) => makeInvitation(tx, [birch], owner))).toMatchObject({
        kind: "in",
      });
      expect(await access()).toEqual(birchOnly);
      const { rows } = await admin.query(
        "select count(*)::int as n from invitations where accepted_at is null and revoked_at is null",
      );
      expect(rows).toEqual([{ n: 0 }]);
    });

    it("gets the one that replaces one that ran out", async () => {
      await invite([acorn]);
      await admin.query(RAN_OUT);
      expect(await during((tx) => makeInvitation(tx, [birch], owner))).toMatchObject({
        kind: "in",
      });
      expect(await access()).toEqual(birchOnly);
    });

    it("gets one sent again", async () => {
      const { id } = await invite([birch]);
      await admin.query(RAN_OUT);
      expect(await during((tx) => reissueInvitation(tx, id))).toMatchObject({ kind: "in" });
      expect(await access()).toEqual(birchOnly);
    });

    it("is refused when it's withdrawn", async () => {
      const { id } = await invite([birch]);
      expect(await during((tx) => revokeInvitation(tx, id))).toMatchObject(refused);
      expect(await access()).toEqual([]);
    });

    it("is a member already by the time a later invitation is made", async () => {
      const given = await answer();
      const [signedIn, invited] = await Promise.allSettled([finish(given), invite([birch], owner)]);
      expect(signedIn).toMatchObject({ status: "fulfilled", value: { kind: "in" } });
      // One came first: either they have its brand alone, or it was refused.
      if (invited.status === "fulfilled") expect(await access()).toEqual(birchOnly);
      else expect(String(invited.reason)).toMatch(/already a member/);
    });
  });

  describe("an answer", () => {
    let other: SignedInThere;
    beforeEach(async () => {
      const { rows } = await admin.query<{ id: string }>(
        `insert into sessions (user_id, token, expires_at)
         values ($1, 'other', now() + interval '1 day') returning id`,
        [owner],
      );
      other = { userId: owner, full: true, sessionId: rows[0]?.id ?? "" };
    });
    /** Time passes for the handoffs waiting. */
    const later = (minutes: number) =>
      admin.query(
        `update session_handoffs set created_at = created_at - make_interval(mins => $1),
           expires_at = expires_at - make_interval(mins => $1),
           sso_answered_at = sso_answered_at - make_interval(mins => $1)`,
        [minutes],
      );
    const left = async () =>
      (
        await admin.query<{ s: number }>(
          "select extract(epoch from sso_answered_at + interval '10 minutes' - expires_at)::int as s from session_handoffs",
        )
      ).rows;

    it("isn't kept alive by asking again whether to switch", async () => {
      const given = await answer();
      for (const minutes of [1, 4, 4]) {
        await later(minutes);
        const asked = await finish(given, other);
        if (asked.kind !== "switch") throw new Error(`${asked.kind} after ${minutes}`);
        given.token = asked.token;
        expect(await left()).toEqual([{ s: 0 }]);
      }
      // Nine minutes in, it still works; the browser signs out in the meantime, or says yes.
      await later(2);
      expect(await finish(given)).toEqual({ kind: "failed" });
      expect(await access()).toEqual([]);
    });

    it("works until then, and once", async () => {
      const given = await answer();
      const asked = await finish(given, other);
      if (asked.kind !== "switch") throw new Error("not asked");
      await later(9);
      const next = { ...given, token: asked.token };
      expect(await finish(next, other, true)).toMatchObject({ kind: "in" });
      expect(await finish(next, other, true)).toEqual({ kind: "none" });
    });

    it("is held to it by the database", async () => {
      await answer();
      await expect(
        admin.query(
          "update session_handoffs set expires_at = sso_answered_at + interval '11 minutes'",
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await expect(
        admin.query("update session_handoffs set sso_answered_at = null"),
      ).rejects.toMatchObject({ code: "23514" });
    });
  });
});
