// Password sign-up can't be used to find out which addresses have accounts: the sign-up rule is
// asked before Better Auth looks the address up, so a refused address gets the same answer whether
// it has an account or not, with email verification on or off. Against a real database, connected
// as backcast_system the way the web app is.
import { randomBytes } from "node:crypto";
import { APIError } from "better-auth/api";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashInvitationToken, SYSTEM_ROLE } from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createAuth, SIGN_UP_NOT_ALLOWED } from "../src/index.ts";

const PASSWORD = "correct horse battery staple";
const BASE = "http://localhost:3000";
const WS = "00000000-0000-4000-8000-00000000e001";

describe.runIf(adminUrl)("sign-up enumeration", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let plain: ReturnType<typeof createAuth>;
  let verifying: ReturnType<typeof createAuth>;
  const sent: string[] = [];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_enum");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    const systemDatabaseUrl = db.systemUrl;
    expect(new URL(systemDatabaseUrl).username).toBe(SYSTEM_ROLE);
    plain = createAuth({
      systemDatabaseUrl,
      secret: randomBytes(32).toString("hex"),
      baseURL: BASE,
    });
    verifying = createAuth({
      systemDatabaseUrl,
      secret: randomBytes(32).toString("hex"),
      baseURL: BASE,
      emailVerification: { send: async (m) => void sent.push(m.to) },
    });
    // The install's owner, made with the setup code.
    const code = await plain.newSetupCode();
    if (!code) throw new Error("no setup code while the install has no users");
    await plain.signUpWithPassword(
      { name: "Owner", email: "owner@example.com", password: PASSWORD },
      new Headers(),
      { setupCode: code },
    );
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'E', 'enum')", [WS]);
  });

  afterAll(async () => {
    await Promise.all([plain?.close(), verifying?.close()]);
    await admin?.end();
    await db?.drop();
  });

  const invite = (email: string, token: string) =>
    admin.query(
      `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
       values ($1, gen_random_uuid(), $2, 'member', $3, now() + interval '7 days')`,
      [WS, email, hashInvitationToken(token)],
    );

  /** What sign-up answered, as the web app's form would see it: a result, or the error's shape. */
  const attempt = async (
    created: ReturnType<typeof createAuth>,
    email: string,
    ctx: { invitationToken?: string; setupCode?: string } = {},
  ) => {
    try {
      const result = await created.signUpWithPassword(
        { name: "Someone", email, password: PASSWORD },
        new Headers(),
        ctx,
      );
      return { ok: true, token: result.token };
    } catch (error) {
      if (!(error instanceof APIError)) throw error;
      return { ok: false, status: error.status, body: error.body };
    }
  };

  for (const [mode, auth] of [
    ["off", () => plain],
    ["on", () => verifying],
  ] as const) {
    it(`answers an address with an account like one without, verification ${mode}`, async () => {
      const before = sent.length;
      const cases: [string, { invitationToken?: string; setupCode?: string }][] = [
        // No invitation at all.
        ["owner@example.com", {}],
        ["nobody@example.com", {}],
        // Upper case, so the account lookup's own normalizing can't tell them apart either.
        ["OWNER@example.com", {}],
        // A guessed invitation token, or a setup code after the first account.
        ["owner@example.com", { invitationToken: "x".repeat(43) }],
        ["nobody@example.com", { invitationToken: "x".repeat(43) }],
        ["owner@example.com", { setupCode: "AAAAA-AAAAA-AAAAA-AAAAA-AAAAA" }],
        ["nobody@example.com", { setupCode: "AAAAA-AAAAA-AAAAA-AAAAA-AAAAA" }],
      ];
      const answers = [];
      for (const [email, ctx] of cases) answers.push(await attempt(auth(), email, ctx));
      const refusal = {
        ok: false,
        status: "FORBIDDEN",
        body: { code: SIGN_UP_NOT_ALLOWED, message: "Sign-up is by invitation only" },
      };
      for (const answer of answers) expect(answer).toEqual(refusal);
      // Nothing was made and nothing mailed.
      expect(sent.length).toBe(before);
      const { rows } = await admin.query("select 1 from users where email = 'nobody@example.com'");
      expect(rows).toHaveLength(0);
    });
  }

  it("still lets an invitation's link in, and tells its holder the address has an account", async () => {
    await invite("new@example.com", "token-new-person-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    await invite("owner@example.com", "token-owner-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    const owner = { invitationToken: "token-owner-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
    // Without verification, the holder of the owner's invitation is told to sign in instead, which
    // is what the invitation page offers someone who already has an account.
    expect(await attempt(plain, "owner@example.com", owner)).toMatchObject({
      ok: false,
      body: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" },
    });
    // With it, the answer is the made-up success Better Auth gives a taken address, and no mail.
    const before = sent.length;
    expect(await attempt(verifying, "owner@example.com", owner)).toEqual({ ok: true, token: null });
    expect(sent.length).toBe(before);
    // A new address with its link gets an account.
    const fresh = await attempt(plain, "new@example.com", {
      invitationToken: "token-new-person-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    expect(fresh).toMatchObject({ ok: true });
    expect(fresh.token).toEqual(expect.any(String));
  });
});
