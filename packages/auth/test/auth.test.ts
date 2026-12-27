// Sign-up and sign-in against a real database, connected as backcast_system the way the web app is.
import { randomBytes } from "node:crypto";
import { APIError } from "better-auth/api";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_ROLE, ensureRoles, hashInvitationToken, migrateUp, SYSTEM_ROLE } from "@backcast/db";
import { dropDatabase } from "@backcast/db/testing";
import {
  createAuth,
  DISABLED_PATHS,
  microsoftEmailVerified,
  socialSignUpAllowed,
} from "../src/index.ts";
import { SIGNUP_SOURCE_COOKIE, signupSourceCookieValue } from "@backcast/core/signup-source";

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl && process.env.BACKCAST_REQUIRE_DB) {
  throw new Error("BACKCAST_REQUIRE_DB is set but DATABASE_URL is not");
}

// Roles are cluster-wide: use the same app password as the db package's tests.
const APP_PASSWORD = "test-only-app-password";
const SYSTEM_PASSWORD = "test-only-system-password";
/** Microsoft's tenant for personal accounts: on its own it proves nothing about the address. */
const CONSUMER_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";
const PASSWORD = "correct horse battery staple";

function withRole(url: string, role: string, password: string): string {
  const u = new URL(url);
  u.username = role;
  u.password = password;
  return u.toString();
}

describe.runIf(adminUrl)("auth", () => {
  const name = `backcast_auth_${randomBytes(4).toString("hex")}`;
  let dbUrl: string;
  let admin: pg.Client;
  let created: ReturnType<typeof createAuth>;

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
      baseURL: "http://localhost:3000",
    });
  });

  afterAll(async () => {
    await created?.close();
    await admin?.end();
    await dropDatabase(name);
  });

  const signUp = (
    email: string,
    password = PASSWORD,
    invitationToken?: string,
    headers?: Headers,
    setupCode?: string,
  ) =>
    created.serializeSignUp(
      () =>
        created.auth.api.signUpEmail({
          body: { email, password, name: "Owner" },
          ...(headers ? { headers } : {}),
        }),
      { ...(invitationToken ? { invitationToken } : {}), ...(setupCode ? { setupCode } : {}) },
    );

  const storedSource = async (email: string) => {
    const { rows } = await admin.query<{ source: unknown }>(
      "select signup_source as source from users where email = $1",
      [email],
    );
    return rows[0]?.source;
  };

  it("tells of a sign-in and of signing out, but not of a session that ran out", async () => {
    const told: [string, string, string | null][] = [];
    const watched = createAuth({
      systemDatabaseUrl: withRole(dbUrl, SYSTEM_ROLE, SYSTEM_PASSWORD),
      secret: randomBytes(32).toString("hex"),
      baseURL: "http://localhost:3000",
      allowSignUp: async () => true,
      onSession: (e) => told.push([e.type, e.userId, e.headers?.get("user-agent") ?? null]),
    });
    const email = "watched@example.com";
    const headers = new Headers({ "user-agent": "agent" });
    const signIn = async () => {
      const { headers: set, response } = await watched.auth.api.signInEmail({
        body: { email, password: PASSWORD },
        headers,
        returnHeaders: true,
      });
      const cookie = set.get("set-cookie")?.split(";")[0] ?? "";
      return { id: response.user.id, headers: new Headers({ "user-agent": "agent", cookie }) };
    };
    try {
      await watched.signUpWithPassword({ name: "W", email, password: PASSWORD }, headers);
      told.length = 0;
      const one = await signIn();
      await watched.auth.api.signOut({ headers: one.headers });
      expect(told).toEqual([
        ["signed_in", one.id, "agent"],
        ["signed_out", one.id, "agent"],
      ]);
      const two = await signIn();
      told.length = 0;
      await admin.query("update sessions set expires_at = now() - interval '1 day'");
      expect(await watched.auth.api.getSession({ headers: two.headers })).toBeNull();
      expect(told).toEqual([]);
      await expect(
        watched.auth.api.signInEmail({ body: { email, password: "not the password" } }),
      ).rejects.toThrow();
      expect(told).toEqual([]);
    } finally {
      await watched.close();
      // The tests after this one start from an install with no users.
      await admin.query("delete from users");
    }
  });

  it("turns the first person away without the setup code, or with a wrong or replaced one", async () => {
    expect(await created.setupCodeRequired()).toBe(true);
    const replaced = await created.newSetupCode();
    expect(replaced).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{5}$/);
    const current = await created.newSetupCode();
    expect(current).not.toBe(replaced);
    // Only the hash is kept.
    const { rows } = await admin.query<{ code_hash: string }>("select code_hash from setup_code");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.code_hash).not.toContain(current?.replaceAll("-", ""));
    for (const code of [undefined, "", "0000-0000", replaced ?? "", `${current}X`]) {
      await expect(
        signUp("owner@example.com", PASSWORD, undefined, undefined, code),
      ).rejects.toMatchObject({ status: "FORBIDDEN" });
    }
    const { rows: users } = await admin.query("select 1 from users");
    expect(users).toHaveLength(0);
  });

  it("lets the first person sign up with the setup code, with the password hashed in accounts", async () => {
    const code = await created.newSetupCode();
    if (!code) throw new Error("no setup code while the install has no users");
    // Typed by hand: lower case, spaces for hyphens.
    const typed = code.toLowerCase().replaceAll("-", " ");
    const result = await signUp("Owner@Example.com", PASSWORD, undefined, undefined, typed);
    expect(result.user.email).toBe("owner@example.com");
    expect(result.user.id).toMatch(/^[0-9a-f-]{36}$/);

    const { rows } = await admin.query<{ password: string; provider_id: string }>(
      "select password, provider_id from accounts",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.provider_id).toBe("credential");
    expect(rows[0]?.password).not.toContain(PASSWORD);
    expect(rows[0]?.password.length).toBeGreaterThan(40);
    // The code is spent: its row is gone, and the form stops asking for one.
    const { rows: codes } = await admin.query("select 1 from setup_code");
    expect(codes).toHaveLength(0);
    expect(await created.setupCodeRequired()).toBe(false);
    expect(await created.newSetupCode()).toBeNull();
    await expect(
      signUp("again@example.com", PASSWORD, undefined, undefined, code),
    ).rejects.toMatchObject({ status: "FORBIDDEN" });
  });

  it("turns everyone after the first away", async () => {
    await expect(signUp("second@example.com")).rejects.toMatchObject({ status: "FORBIDDEN" });
    // Without email verification, the refusal is exactly what it was before verification existed:
    // a 403 with this body, and no SIGN_UP_NOT_ALLOWED code.
    const refusal = await signUp("second@example.com").catch((e: unknown) => e);
    const before = new APIError("FORBIDDEN", { message: "Sign-up is by invitation only" });
    expect(refusal).toBeInstanceOf(APIError);
    expect((refusal as APIError).statusCode).toBe(403);
    expect((refusal as APIError).body).toEqual(before.body);
    expect(JSON.stringify((refusal as APIError).body)).not.toContain("SIGN_UP_NOT_ALLOWED");
    // And over HTTP, through the handler, the same status and body.
    const response = await created.serializeSignUp(() =>
      created.auth.api.signUpEmail({
        body: { email: "second@example.com", password: PASSWORD, name: "Owner" },
        asResponse: true,
      }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(before.body);
    const { rows } = await admin.query("select 1 from users where email = 'second@example.com'");
    expect(rows).toHaveLength(0);
  });

  it("lets in someone with an open invitation's link for that address, and no other", async () => {
    const ws = "00000000-0000-4000-8000-00000000a001";
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'Invites', 'invites')", [
      ws,
    ]);
    const invite = async (email: string, token: string, state: "open" | "revoked" | "expired") => {
      await admin.query(
        `insert into invitations (workspace_id, id, email, role, token_hash, expires_at, revoked_at)
         values ($1, gen_random_uuid(), $2, 'member', $3,
                 now() + ($4 || ' days')::interval, $5)`,
        [
          ws,
          email,
          hashInvitationToken(token),
          state === "expired" ? "-1" : "7",
          state === "revoked" ? new Date() : null,
        ],
      );
    };
    await invite("invited@example.com", "token-invited", "open");
    await invite("revoked@example.com", "token-revoked", "revoked");
    await invite("expired@example.com", "token-expired", "expired");
    // Knowing the address was invited isn't enough, nor is another invitation's link.
    await expect(signUp("invited@example.com")).rejects.toMatchObject({ status: "FORBIDDEN" });
    await expect(signUp("invited@example.com", PASSWORD, "token-revoked")).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
    expect((await signUp("Invited@Example.com", PASSWORD, "token-invited")).user.email).toBe(
      "invited@example.com",
    );
    await expect(signUp("revoked@example.com", PASSWORD, "token-revoked")).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
    await expect(signUp("expired@example.com", PASSWORD, "token-expired")).rejects.toMatchObject({
      status: "FORBIDDEN",
    });
  });

  it("keeps a password sign-up's source from its cookie, and null without one", async () => {
    const ws = "00000000-0000-4000-8000-00000000a051";
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'Src', 'src')", [ws]);
    for (const [email, token] of [
      ["sourced@example.com", "token-sourced"],
      ["unsourced@example.com", "token-unsourced"],
    ] as const) {
      await admin.query(
        `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
         values ($1, gen_random_uuid(), $2, 'member', $3, now() + interval '7 days')`,
        [ws, email, hashInvitationToken(token)],
      );
    }
    const cookie = `other=1; ${SIGNUP_SOURCE_COOKIE}=${signupSourceCookieValue({
      utm_source: "news",
      utm_campaign: "spring",
    })}`;
    const response = await created.serializeSignUp(
      () =>
        created.auth.api.signUpEmail({
          body: { email: "sourced@example.com", password: PASSWORD, name: "Sourced" },
          headers: new Headers({ cookie }),
          returnHeaders: true,
        }),
      { invitationToken: "token-sourced" },
    );
    expect(await storedSource("sourced@example.com")).toEqual({
      utm_source: "news",
      utm_campaign: "spring",
    });
    // The cookie is spent: the answer clears it.
    expect(response.headers.getSetCookie().join("\n")).toMatch(
      new RegExp(`${SIGNUP_SOURCE_COOKIE}=;[^\\n]*Max-Age=0`, "i"),
    );

    await signUp(
      "unsourced@example.com",
      PASSWORD,
      "token-unsourced",
      new Headers({ cookie: "other=1" }),
    );
    expect(await storedSource("unsourced@example.com")).toBeNull();
  });

  it("lets Google or Microsoft make an account only for an invited address they vouch for", async () => {
    const ws = "00000000-0000-4000-8000-00000000a002";
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'Social', 'social')", [
      ws,
    ]);
    await admin.query(
      `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
       values ($1, gen_random_uuid(), 'social@example.com', 'member', md5('a') || md5('b'), now() + interval '1 day')`,
      [ws],
    );
    const pool = new pg.Pool({ connectionString: withRole(dbUrl, SYSTEM_ROLE, SYSTEM_PASSWORD) });
    try {
      expect(
        await socialSignUpAllowed({ email: "Social@Example.com", emailVerified: true }, pool),
      ).toBe(true);
      expect(
        await socialSignUpAllowed({ email: "social@example.com", emailVerified: false }, pool),
      ).toBe(false);
      expect(
        await socialSignUpAllowed({ email: "stranger@example.com", emailVerified: true }, pool),
      ).toBe(false);
    } finally {
      await pool.end();
    }
  });

  describe("Google sign-in, through Better Auth's own callback", () => {
    // Google's side is stubbed: its token endpoint answers with an ID token for `profile`.
    const BASE = "http://localhost:3000";
    let google: ReturnType<typeof createAuth>;
    beforeAll(() => {
      google = createAuth({
        systemDatabaseUrl: withRole(dbUrl, SYSTEM_ROLE, SYSTEM_PASSWORD),
        secret: randomBytes(32).toString("hex"),
        baseURL: BASE,
        socialProviders: { google: { clientId: "test-client", clientSecret: "test-secret" } },
      });
    });
    afterAll(async () => {
      vi.restoreAllMocks();
      await google?.close();
    });

    const idToken = (claims: object) =>
      [
        { alg: "none", typ: "JWT" },
        { iss: "https://accounts.google.com", ...claims },
      ]
        .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
        .join(".") + ".";

    /** Starts Continue with Google, then comes back from Google as `profile`. */
    async function signInAs(
      profile: { sub: string; email: string; email_verified: boolean },
      extraCookie?: string,
    ) {
      const start = await google.auth.handler(
        new Request(`${BASE}/api/auth/sign-in/social`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE },
          body: JSON.stringify({
            provider: "google",
            callbackURL: "/w/home",
            errorCallbackURL: "/sign-in",
          }),
        }),
      );
      const { url } = (await start.json()) as { url: string };
      const state = new URL(url).searchParams.get("state") ?? "";
      const cookie = [
        ...start.headers.getSetCookie().map((c) => c.split(";")[0]),
        ...(extraCookie ? [extraCookie] : []),
      ].join("; ");
      const realFetch = globalThis.fetch;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const target = input instanceof Request ? input.url : String(input);
        if (!target.startsWith("https://oauth2.googleapis.com/token"))
          return realFetch(input, init);
        return Response.json({
          access_token: "google-access-token",
          token_type: "Bearer",
          expires_in: 3600,
          id_token: idToken({ aud: "test-client", name: "Someone", ...profile }),
        });
      });
      try {
        const back = await google.auth.handler(
          new Request(`${BASE}/api/auth/callback/google?code=c&state=${state}`, {
            headers: { cookie },
          }),
        );
        return {
          status: back.status,
          location: back.headers.get("location") ?? "",
          setCookies: back.headers.getSetCookie(),
        };
      } finally {
        vi.restoreAllMocks();
      }
    }

    it("sends someone without an invitation back to sign-in with a reason", async () => {
      const back = await signInAs({
        sub: "g-stranger",
        email: "nobody@example.com",
        email_verified: true,
      });
      expect(back.status).toBe(302);
      expect(back.location).toMatch(/^\/sign-in\?error=unable_to_create_user/);
      const { rows } = await admin.query("select 1 from users where email = 'nobody@example.com'");
      expect(rows).toHaveLength(0);
    });

    it("never joins a password account, even for an address Google vouches for", async () => {
      // Whoever made the password account may not own the address: they keep their password.
      const back = await signInAs({
        sub: "g-owner",
        email: "owner@example.com",
        email_verified: true,
      });
      expect(back.location).toMatch(/^\/sign-in\?error=account_not_linked/);
      const { rows } = await admin.query(
        `select 1 from accounts a join users u on u.id = a.user_id
         where u.email = 'owner@example.com' and a.provider_id = 'google'`,
      );
      expect(rows).toHaveLength(0);
    });

    it("makes an invited account, keeps no ID token, and signs it in again", async () => {
      const ws = "00000000-0000-4000-8000-00000000a0c1";
      await admin.query("insert into workspaces (id, name, slug) values ($1, 'G', 'g-invites')", [
        ws,
      ]);
      await admin.query(
        `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
         values ($1, gen_random_uuid(), 'googler@example.com', 'member', md5('g') || md5('h'),
                 now() + interval '1 day')`,
        [ws],
      );
      const profile = { sub: "g-new", email: "googler@example.com", email_verified: true };
      expect((await signInAs(profile)).location).toBe("/w/home");
      // No sign-up page cookie came along: nothing recorded.
      expect(await storedSource("googler@example.com")).toBeNull();
      const { rows } = await admin.query<{ access_token: string | null; id_token: string | null }>(
        `select a.access_token, a.id_token from accounts a join users u on u.id = a.user_id
         where u.email = 'googler@example.com' and a.provider_id = 'google'`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id_token).toBeNull();
      expect(rows[0]?.access_token).not.toContain("google-access-token");
      // Back again: the same Google account signs in, and still no ID token is kept.
      expect((await signInAs(profile)).location).toBe("/w/home");
      const again = await admin.query<{ id_token: string | null }>(
        `select a.id_token from accounts a join users u on u.id = a.user_id
         where u.email = 'googler@example.com'`,
      );
      expect(again.rows.map((r) => r.id_token)).toEqual([null]);
    });

    it("carries the sign-up page's source through Google's round trip", async () => {
      const ws = "00000000-0000-4000-8000-00000000a0c5";
      await admin.query("insert into workspaces (id, name, slug) values ($1, 'GS', 'g-source')", [
        ws,
      ]);
      await admin.query(
        `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
         values ($1, gen_random_uuid(), 'g-sourced@example.com', 'member', md5('s') || md5('t'),
                 now() + interval '1 day')`,
        [ws],
      );
      const profile = { sub: "g-sourced", email: "g-sourced@example.com", email_verified: true };
      const source = signupSourceCookieValue({ utm_source: "x", utm_medium: "cpc" });
      const back = await signInAs(profile, `${SIGNUP_SOURCE_COOKIE}=${encodeURIComponent(source)}`);
      expect(back.location).toBe("/w/home");
      expect(await storedSource("g-sourced@example.com")).toEqual({
        utm_source: "x",
        utm_medium: "cpc",
      });
      expect(back.setCookies.join("\n")).toMatch(
        new RegExp(`${SIGNUP_SOURCE_COOKIE}=;[^\\n]*Max-Age=0`, "i"),
      );
      // Signing in again later changes nothing, whatever cookie it brings: the first touch stays.
      const again = signupSourceCookieValue({ utm_source: "later" });
      await signInAs(profile, `${SIGNUP_SOURCE_COOKIE}=${again}`);
      expect(await storedSource("g-sourced@example.com")).toEqual({
        utm_source: "x",
        utm_medium: "cpc",
      });
    });

    it("makes no account from Google when the install sets its own sign-up rule", async () => {
      const custom = createAuth({
        systemDatabaseUrl: withRole(dbUrl, SYSTEM_ROLE, SYSTEM_PASSWORD),
        secret: randomBytes(32).toString("hex"),
        baseURL: BASE,
        allowSignUp: async () => true,
        socialProviders: { google: { clientId: "test-client", clientSecret: "test-secret" } },
      });
      const saved = google;
      google = custom;
      try {
        const back = await signInAs({
          sub: "g-custom",
          email: "social@example.com",
          email_verified: true,
        });
        expect(back.location).toMatch(/^\/sign-in\?error=unable_to_create_user/);
      } finally {
        google = saved;
        await custom.close();
      }
    });

    it("never links an address Google doesn't vouch for", async () => {
      const back = await signInAs({
        sub: "g-unverified",
        email: "invited@example.com",
        email_verified: false,
      });
      expect(back.location).toMatch(/^\/sign-in\?error=account_not_linked/);
    });

    it("refuses a posted ID token: sign-in goes through the redirect only", async () => {
      const res = await google.auth.handler(
        new Request(`${BASE}/api/auth/sign-in/social`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: BASE },
          body: JSON.stringify({
            provider: "google",
            idToken: {
              token: idToken({ sub: "g-id", email: "googler@example.com", email_verified: true }),
            },
          }),
        }),
      );
      // Refused as unsupported, before any check of the token itself.
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("ID_TOKEN_NOT_SUPPORTED");
    });

    it("sends a callback with no matching sign-in to the sign-in page", async () => {
      const back = await google.auth.handler(
        new Request(`${BASE}/api/auth/callback/google?code=c&state=made-up`),
      );
      expect(back.headers.get("location") ?? "").toMatch(
        /^http:\/\/localhost:3000\/sign-in\?error=/,
      );
    });
  });

  describe("one sign-in across workspace subdomains", () => {
    // The shared host signs in; each workspace has its own subdomain under the same domain.
    const SHARED = "http://app.backcast.test:3461";
    const ACME = "http://acme.backcast.test:3461";
    let shared: ReturnType<typeof createAuth>;
    beforeAll(() => {
      shared = createAuth({
        systemDatabaseUrl: withRole(dbUrl, SYSTEM_ROLE, SYSTEM_PASSWORD),
        secret: randomBytes(32).toString("hex"),
        baseURL: SHARED,
        cookieDomain: "backcast.test",
        cookiePrefix: "backcast-shared",
        trustedOrigins: ["http://*.backcast.test:3461"],
        allowSocialSignUp: async () => true,
        socialProviders: { google: { clientId: "test-client", clientSecret: "test-secret" } },
      });
    });
    afterAll(async () => {
      vi.restoreAllMocks();
      await shared?.close();
    });

    const startGoogle = (callbackURL: string) =>
      shared.auth.handler(
        new Request(`${SHARED}/api/auth/sign-in/social`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: SHARED },
          body: JSON.stringify({ provider: "google", callbackURL, errorCallbackURL: "/sign-in" }),
        }),
      );

    it("returns Google sign-in to the workspace it started from, signed in on every subdomain", async () => {
      const start = await startGoogle(`${ACME}/b/1`);
      expect(start.status).toBe(200);
      const { url } = (await start.json()) as { url: string };
      const state = new URL(url).searchParams.get("state") ?? "";
      const cookie = start.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      const realFetch = globalThis.fetch;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
        const target = input instanceof Request ? input.url : String(input);
        if (!target.startsWith("https://oauth2.googleapis.com/token"))
          return realFetch(input, init);
        const claims = {
          iss: "https://accounts.google.com",
          aud: "test-client",
          sub: "g-subdomains",
          email: "subdomains@example.com",
          email_verified: true,
        };
        const token =
          [{ alg: "none", typ: "JWT" }, claims]
            .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
            .join(".") + ".";
        return Response.json({
          access_token: "google-access-token",
          token_type: "Bearer",
          expires_in: 3600,
          id_token: token,
        });
      });
      try {
        const back = await shared.auth.handler(
          new Request(`${SHARED}/api/auth/callback/google?code=c&state=${state}`, {
            headers: { cookie },
          }),
        );
        expect(back.headers.get("location")).toBe(`${ACME}/b/1`);
        const session = back.headers
          .getSetCookie()
          .find((c) => c.startsWith("backcast-shared.session_token="));
        // On the parent domain, so the workspace's host gets it too.
        expect(session).toMatch(/Domain=backcast\.test/i);
      } finally {
        vi.restoreAllMocks();
      }
    });

    // Better Auth skips its origin checks under test (NODE_ENV=test). The guard on a return
    // target is the web app's safeNext, tested there and in the subdomain browser checks.
  });

  it("signs in with the right password only, and resolves the session from its cookie", async () => {
    await expect(
      created.auth.api.signInEmail({
        body: { email: "owner@example.com", password: "wrong password!!" },
      }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });

    const response = await created.auth.api.signInEmail({
      body: { email: "owner@example.com", password: PASSWORD },
      asResponse: true,
    });
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookie).toMatch(/session_token=/);

    const session = await created.auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe("owner@example.com");
  });

  it("does not record IP addresses", async () => {
    const { rows } = await admin.query<{ ip_address: string | null }>(
      "select ip_address from sessions",
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.ip_address ?? "").toBe("");
  });

  it("keeps the app role out of sessions, accounts and verifications", async () => {
    const app = new pg.Client({ connectionString: withRole(dbUrl, APP_ROLE, APP_PASSWORD) });
    await app.connect();
    try {
      for (const table of ["sessions", "accounts", "verifications"]) {
        await expect(app.query(`select * from ${table}`), table).rejects.toMatchObject({
          code: "42501",
        });
      }
    } finally {
      await app.end();
    }
  });

  it("answers 404 to every password check over HTTP, and still serves the session", async () => {
    const post = (path: string, body: object, cookie = "") =>
      created.auth.handler(
        new Request(`http://localhost:3000/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
          body: JSON.stringify(body),
        }),
      );
    const signIn = await post("/sign-in/email", { email: "owner@example.com", password: PASSWORD });
    expect(signIn.status).toBe(404);
    expect(signIn.headers.get("set-cookie")).toBeNull();
    const signUp = await post("/sign-up/email", {
      email: "http@example.com",
      password: PASSWORD,
      name: "Someone",
    });
    expect(signUp.status).toBe(404);
    const { rows } = await admin.query("select 1 from users where email = 'http@example.com'");
    expect(rows).toHaveLength(0);

    // The routes the app still uses answer as before.
    const signedIn = await created.auth.api.signInEmail({
      body: { email: "owner@example.com", password: PASSWORD },
      asResponse: true,
    });
    const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
    const session = await created.auth.handler(
      new Request("http://localhost:3000/api/auth/get-session", { headers: { cookie } }),
    );
    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ user: { email: "owner@example.com" } });

    // A session cookie alone doesn't open the routes that test the current password.
    const verify = await post("/verify-password", { password: PASSWORD }, cookie);
    expect(verify.status).toBe(404);
    const change = await post(
      "/change-password",
      { currentPassword: PASSWORD, newPassword: "another long password" },
      cookie,
    );
    expect(change.status).toBe(404);
    await expect(
      created.auth.api.signInEmail({ body: { email: "owner@example.com", password: PASSWORD } }),
    ).resolves.toMatchObject({ user: { email: "owner@example.com" } });

    const signOut = await post("/sign-out", {}, cookie);
    expect(signOut.status).not.toBe(404);
  });

  // A contract (docs: develop/plugins): a host's own pages on the shared host call this with the
  // browser's cookie to learn who is signed in. Keep it enabled, and keep these fields.
  it("serves GET /api/auth/get-session with the user's id and email, and null signed out", async () => {
    expect(DISABLED_PATHS).not.toContain("/get-session");
    const signedIn = await created.auth.api.signInEmail({
      body: { email: "owner@example.com", password: PASSWORD },
      asResponse: true,
    });
    const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
    const get = (headers: Record<string, string>) =>
      created.auth.handler(
        new Request("http://localhost:3000/api/auth/get-session", { method: "GET", headers }),
      );
    const res = await get({ cookie });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: Record<string, unknown>; session: unknown };
    expect(body.user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.user.email).toBe("owner@example.com");
    expect(body.session).toBeTruthy();
    const out = await get({});
    expect(out.status).toBe(200);
    expect(await out.json()).toBeNull();
  });

  it("trusts a Microsoft email only when Microsoft verified its domain (xms_edov)", () => {
    const email = "sam@contoso.com";
    expect(microsoftEmailVerified({ email, xms_edov: true })).toBe(true);
    expect(microsoftEmailVerified({ email, xms_edov: "1" })).toBe(true);
    // No claim, or a claim that says no: the tenant's say-so isn't proof.
    expect(microsoftEmailVerified({ email, tid: "some-work-tenant" })).toBe(false);
    expect(microsoftEmailVerified({ email, xms_edov: false })).toBe(false);
    expect(microsoftEmailVerified({ email, verified_primary_email: [email] })).toBe(false);
    // The personal-account tenant proves nothing by itself either.
    expect(microsoftEmailVerified({ email: "sam@outlook.com", tid: CONSUMER_TENANT })).toBe(false);
    // An explicit "not verified" wins, and there's nothing to trust without an address.
    expect(microsoftEmailVerified({ email, xms_edov: true, email_verified: false })).toBe(false);
    expect(microsoftEmailVerified({ xms_edov: true })).toBe(false);
  });

  it("refuses a short secret", () => {
    expect(() =>
      createAuth({ systemDatabaseUrl: dbUrl, secret: "short", baseURL: "http://localhost:3000" }),
    ).toThrow(/32 characters/);
  });
});
