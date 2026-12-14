// Email verification for password sign-up (AuthConfig.emailVerification), against a real database
// connected as backcast_system, with Google's and Microsoft's token endpoints stubbed.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureRoles, hashInvitationToken, migrateUp, SYSTEM_ROLE } from "@backcast/db";
import { dropDatabase } from "@backcast/db/testing";
import { createAuth, SIGN_UP_NOT_ALLOWED } from "../src/index.ts";

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl && process.env.BACKCAST_REQUIRE_DB) {
  throw new Error("BACKCAST_REQUIRE_DB is set but DATABASE_URL is not");
}

// Roles are cluster-wide: use the same passwords as the other database tests.
const APP_PASSWORD = "test-only-app-password";
const SYSTEM_PASSWORD = "test-only-system-password";
const PASSWORD = "correct horse battery staple";
const BASE = "http://localhost:3000";

function withRole(url: string, role: string, password: string): string {
  const u = new URL(url);
  u.username = role;
  u.password = password;
  return u.toString();
}

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

describe.runIf(adminUrl)("email verification", () => {
  const name = `backcast_verify_${randomBytes(4).toString("hex")}`;
  let dbUrl: string;
  let admin: pg.Client;
  let created: ReturnType<typeof createAuth>;
  const sent: { to: string; name: string; url: string }[] = [];

  beforeAll(async () => {
    const root = new pg.Client({ connectionString: adminUrl });
    await root.connect();
    await root.query(`create database ${name}`);
    await root.end();
    const u = new URL(adminUrl ?? "");
    u.pathname = `/${name}`;
    dbUrl = u.toString();
    admin = new pg.Client({ connectionString: dbUrl });
    await admin.connect();
    await ensureRoles(admin, { app: APP_PASSWORD, system: SYSTEM_PASSWORD });
    await migrateUp(admin);
    created = createAuth({
      systemDatabaseUrl: withRole(dbUrl, SYSTEM_ROLE, SYSTEM_PASSWORD),
      secret: randomBytes(32).toString("hex"),
      baseURL: BASE,
      // Open sign-up, as a hosted trial has: verification is what stands between a stranger and
      // someone else's address.
      allowSignUp: async () => true,
      allowSocialSignUp: async (user) => user.emailVerified,
      socialProviders: {
        google: { clientId: "test-client", clientSecret: "test-secret" },
        microsoft: { clientId: "test-client", clientSecret: "test-secret" },
      },
      emailVerification: {
        send: async (message) => {
          sent.push(message);
        },
      },
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await created?.close();
    await admin?.end();
    await dropDatabase(name);
  });

  const signUp = (email: string, callbackURL?: string) =>
    created.serializeSignUp(() =>
      created.auth.api.signUpEmail({
        body: {
          email,
          password: PASSWORD,
          name: "Someone",
          ...(callbackURL ? { callbackURL } : {}),
        },
      }),
    );
  const signIn = (email: string) =>
    created.auth.api.signInEmail({ body: { email, password: PASSWORD }, asResponse: true });
  const lastLinkTo = (to: string) => {
    const message = sent.findLast((m) => m.to === to);
    if (!message) throw new Error(`no link sent to ${to}`);
    return message.url;
  };
  const verified = async (email: string) =>
    (
      await admin.query<{ email_verified: boolean }>(
        "select email_verified from users where email = $1",
        [email],
      )
    ).rows[0]?.email_verified;

  const idToken = (claims: object) =>
    [{ alg: "none", typ: "JWT" }, claims]
      .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
      .join(".") + ".";

  const PROVIDERS = {
    google: {
      token: "https://oauth2.googleapis.com/token",
      claims: (email: string, sub: string) => ({
        iss: "https://accounts.google.com",
        aud: "test-client",
        sub,
        email,
        email_verified: true,
      }),
    },
    microsoft: {
      token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
      // xms_edov: Microsoft verified the address's domain as the tenant's own.
      claims: (email: string, sub: string) => ({
        iss: "https://login.microsoftonline.com/some-tenant/v2.0",
        aud: "test-client",
        sub,
        oid: sub,
        email,
        name: "Someone",
        xms_edov: true,
      }),
    },
  } as const;

  /** Continue with Google or Microsoft, coming back as a provider-verified `email`. */
  async function socialSignIn(provider: keyof typeof PROVIDERS, email: string) {
    const start = await created.auth.handler(
      new Request(`${BASE}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE },
        body: JSON.stringify({ provider, callbackURL: "/w/home", errorCallbackURL: "/sign-in" }),
      }),
    );
    const { url } = (await start.json()) as { url: string };
    const state = new URL(url).searchParams.get("state") ?? "";
    const realFetch = globalThis.fetch;
    const { token, claims } = PROVIDERS[provider];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const target = input instanceof Request ? input.url : String(input);
      if (!target.startsWith(token)) return realFetch(input, init);
      return Response.json({
        access_token: "provider-access-token",
        token_type: "Bearer",
        expires_in: 3600,
        id_token: idToken({ name: "Someone", ...claims(email, `${provider}-${email}`) }),
      });
    });
    try {
      const back = await created.auth.handler(
        new Request(`${BASE}/api/auth/callback/${provider}?code=c&state=${state}`, {
          headers: { cookie: cookieOf(start) },
        }),
      );
      return { location: back.headers.get("location") ?? "", cookie: cookieOf(back) };
    } finally {
      vi.restoreAllMocks();
    }
  }

  const linked = async (email: string, provider: string) =>
    (
      await admin.query(
        `select 1 from accounts a join users u on u.id = a.user_id
         where u.email = $1 and a.provider_id = $2`,
        [email, provider],
      )
    ).rows.length;

  it("mails a link at sign-up, and starts no session", async () => {
    const result = await signUp("New@Example.com", "/sign-in?next=%2Fw%2Fhome");
    expect(result.token).toBeNull();
    expect(result.user.emailVerified).toBe(false);
    expect(await verified("new@example.com")).toBe(false);
    const link = new URL(lastLinkTo("new@example.com"));
    expect(link.origin + link.pathname).toBe(`${BASE}/api/auth/verify-email`);
    expect(link.searchParams.get("callbackURL")).toBe("/sign-in?next=%2Fw%2Fhome");
    const { rows } = await admin.query(
      "select 1 from sessions s join users u on u.id = s.user_id where u.email = 'new@example.com'",
    );
    expect(rows).toHaveLength(0);
  });

  it("refuses sign-in until the address is verified, and sends a fresh link", async () => {
    await signUp("waiting@example.com");
    const before = sent.length;
    await expect(
      created.auth.api.signInEmail({ body: { email: "waiting@example.com", password: PASSWORD } }),
    ).rejects.toMatchObject({
      status: "FORBIDDEN",
      body: { code: "EMAIL_NOT_VERIFIED" },
    });
    expect(sent.length).toBe(before + 1);
    expect(sent.at(-1)?.to).toBe("waiting@example.com");
  });

  it("never lets a wrong password learn that an account is unverified", async () => {
    const before = sent.length;
    await expect(
      created.auth.api.signInEmail({
        body: { email: "waiting@example.com", password: "a wrong password" },
      }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    expect(sent.length).toBe(before);
  });

  for (const provider of ["google", "microsoft"] as const) {
    it(`never joins ${provider} to an unverified password account`, async () => {
      const email = `squatted-${provider}@example.com`;
      // Someone signs up with an address that isn't theirs, and never confirms it.
      await signUp(email);
      // The address's owner then signs in with the provider, which vouches for it.
      const back = await socialSignIn(provider, email);
      expect(back.location).toMatch(/^\/sign-in\?error=account_not_linked/);
      expect(back.cookie).not.toMatch(/session_token=[^;]+/);
      expect(await linked(email, provider)).toBe(0);
      expect(await verified(email)).toBe(false);
    });
  }

  it("verifies the address from the link and sends them on, without signing anyone in", async () => {
    await signUp("follow@example.com", "/sign-in?next=%2Fw%2Fhome");
    const res = await created.auth.handler(new Request(lastLinkTo("follow@example.com")));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/sign-in?next=%2Fw%2Fhome");
    // Whoever opens the link isn't signed in to the account: that takes its password.
    expect(cookieOf(res)).not.toMatch(/session_token=[^;]+/);
    expect(await verified("follow@example.com")).toBe(true);
    // And the password works from now on.
    expect((await signIn("follow@example.com")).status).toBe(200);
  });

  it("makes a fresh link for an unverified account, the same one sign-in would mail", async () => {
    const result = await signUp("resend@example.com");
    const before = sent.length;
    const fresh = await created.verificationLink(result.user.id, "/sign-in?confirmed=1");
    // It mails nothing itself: the caller sends it, within its limits.
    expect(sent.length).toBe(before);
    expect(fresh).toMatchObject({ email: "resend@example.com", name: "Someone" });
    const link = new URL(fresh?.url ?? "");
    expect(link.origin + link.pathname).toBe(`${BASE}/api/auth/verify-email`);
    expect(link.searchParams.get("callbackURL")).toBe("/sign-in?confirmed=1");
    const res = await created.auth.handler(new Request(link));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/sign-in?confirmed=1");
    expect(cookieOf(res)).not.toMatch(/session_token=[^;]+/);
    expect(await verified("resend@example.com")).toBe(true);
    // Verified now, so there's nothing to resend; nor for someone who doesn't exist.
    expect(await created.verificationLink(result.user.id)).toBeNull();
    expect(await created.verificationLink("00000000-0000-4000-8000-000000000000")).toBeNull();
    expect(await created.verificationLink("not a uuid")).toBeNull();
  });

  it("joins Google to a password account once its owner has verified the address", async () => {
    const back = await socialSignIn("google", "follow@example.com");
    expect(back.location).toBe("/w/home");
    expect(await linked("follow@example.com", "google")).toBe(1);
  });

  it("sends a bad or expired link back with a reason, and verifies nothing", async () => {
    await signUp("forged@example.com", "/sign-in");
    const link = new URL(lastLinkTo("forged@example.com"));
    link.searchParams.set("token", `${link.searchParams.get("token") ?? ""}x`);
    const res = await created.auth.handler(new Request(link));
    expect(res.headers.get("location")).toBe("/sign-in?error=INVALID_TOKEN");
    expect(cookieOf(res)).not.toMatch(/session_token=[^;]+/);
    expect(await verified("forged@example.com")).toBe(false);

    const short = createAuth({
      systemDatabaseUrl: withRole(dbUrl, SYSTEM_ROLE, SYSTEM_PASSWORD),
      secret: randomBytes(32).toString("hex"),
      baseURL: BASE,
      allowSignUp: async () => true,
      emailVerification: { send: async (m) => void sent.push(m), expiresIn: 1 },
    });
    try {
      await short.serializeSignUp(() =>
        short.auth.api.signUpEmail({
          body: {
            email: "late@example.com",
            password: PASSWORD,
            name: "Late",
            callbackURL: "/sign-in",
          },
        }),
      );
      await new Promise((r) => setTimeout(r, 2100));
      const late = await short.auth.handler(new Request(lastLinkTo("late@example.com")));
      expect(late.headers.get("location")).toBe("/sign-in?error=TOKEN_EXPIRED");
      expect(await verified("late@example.com")).toBe(false);
    } finally {
      await short.close();
    }
  });

  it("never replaces an unconfirmed account on a second sign-up for its address", async () => {
    // Replacing it would let anyone allowed to sign up for the address swap in their own password
    // after its owner signed up, and have the owner confirm that account instead.
    const first = await signUp("pending@example.com", "/sign-in");
    const link = lastLinkTo("pending@example.com");
    const before = sent.length;
    const again = await signUp("pending@example.com", "/sign-in");
    expect(again.token).toBeNull();
    expect(sent.length).toBe(before);
    const { rows } = await admin.query<{ id: string }>(
      "select id from users where email = 'pending@example.com'",
    );
    expect(rows.map((r) => r.id)).toEqual([first.user.id]);
    // The first link still confirms the first account.
    const res = await created.auth.handler(new Request(link));
    expect(res.headers.get("location")).toBe("/sign-in");
    expect(await verified("pending@example.com")).toBe(true);
  });

  it("answers a sign-up for a taken address like a new one, and mails nothing", async () => {
    const before = sent.length;
    const again = await signUp("follow@example.com");
    expect(again.token).toBeNull();
    expect(sent.length).toBe(before);
    const { rows } = await admin.query("select 1 from users where email = 'follow@example.com'");
    expect(rows).toHaveLength(1);
  });

  it("still says so when the sign-up rule refuses an address", async () => {
    const closed = createAuth({
      systemDatabaseUrl: withRole(dbUrl, SYSTEM_ROLE, SYSTEM_PASSWORD),
      secret: randomBytes(32).toString("hex"),
      baseURL: BASE,
      emailVerification: { send: async (m) => void sent.push(m) },
    });
    try {
      // The default rule: the database already has users, and there's no invitation.
      await expect(
        closed.serializeSignUp(() =>
          closed.auth.api.signUpEmail({
            body: { email: "uninvited@example.com", password: PASSWORD, name: "Nobody" },
          }),
        ),
      ).rejects.toMatchObject({ body: { code: SIGN_UP_NOT_ALLOWED } });
      const { rows } = await admin.query(
        "select 1 from users where email = 'uninvited@example.com'",
      );
      expect(rows).toHaveLength(0);

      // An invitation's link still lets someone in, to verify like anyone else.
      const ws = "00000000-0000-4000-8000-00000000b001";
      await admin.query("insert into workspaces (id, name, slug) values ($1, 'V', 'verify')", [ws]);
      await admin.query(
        `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
         values ($1, gen_random_uuid(), 'invited@example.com', 'member', $2, now() + interval '1 day')`,
        [ws, hashInvitationToken("token-invited")],
      );
      const before = sent.length;
      const result = await closed.serializeSignUp(
        () =>
          closed.auth.api.signUpEmail({
            body: { email: "invited@example.com", password: PASSWORD, name: "Invited" },
          }),
        { invitationToken: "token-invited" },
      );
      expect(result.token).toBeNull();
      expect(sent.length).toBe(before + 1);
    } finally {
      await closed.close();
    }
  });

  it("answers 404 to Better Auth's own resend route over HTTP", async () => {
    const before = sent.length;
    const res = await created.auth.handler(
      new Request(`${BASE}/api/auth/send-verification-email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE },
        body: JSON.stringify({ email: "waiting@example.com" }),
      }),
    );
    expect(res.status).toBe(404);
    expect(sent.length).toBe(before);
  });
});

describe("without email verification", () => {
  it("requires nothing, and still never links an unverified account", async () => {
    // Sign-up without it is covered in auth.test.ts against a database; here, the options. No
    // connection is made.
    const auth = createAuth({
      systemDatabaseUrl: "postgres://unused@localhost:1/none",
      secret: randomBytes(32).toString("hex"),
      baseURL: BASE,
    });
    try {
      const options = auth.auth.options;
      expect(options.emailAndPassword?.requireEmailVerification).toBe(false);
      expect(options.emailVerification).toBeUndefined();
      expect(options.account?.accountLinking).toMatchObject({
        requireLocalEmailVerified: true,
        trustedProviders: [],
      });
      // Better Auth's resend route is left as it was.
      expect(options.disabledPaths).not.toContain("/send-verification-email");
      // And there's no link to resend: no query is made.
      expect(await auth.verificationLink("00000000-0000-4000-8000-000000000000")).toBeNull();
    } finally {
      await auth.close();
    }
  });
});
