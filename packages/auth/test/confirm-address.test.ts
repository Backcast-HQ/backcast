// The emailed link that confirms a new account's address (ADR 0065). Anyone can make an account with
// someone else's address, so a click alone must never make their password work on it.
import { issuePasswordReset } from "@backcast/db";
import { adminUrl, deadlockOnce, migratedDatabase } from "@backcast/db/testing";
import { signJWT } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAuth } from "../src/index.ts";
import { BASE, PROVIDERS, trip } from "./providers.ts";

const PASSWORD = "correct horse battery staple";
const OWNERS = "the owner's own password";
const ADA = "ada@example.com";
const SECRET = "a-test-only-secret-at-least-32-characters";

describe.runIf(adminUrl)("confirming an address", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let made: ReturnType<typeof createAuth>;
  const sent: string[] = [];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_confirm");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    made = createAuth({
      systemDatabaseUrl: db.systemUrl,
      secret: SECRET,
      baseURL: BASE,
      allowSignUp: async () => true,
      socialProviders: PROVIDERS,
      heldSignInPath: "/sign-in/account",
      emailVerification: { send: async ({ url }) => void sent.push(url), page: "/confirm-address" },
    });
  }, 120_000);
  afterAll(async () => {
    await made?.close();
    await admin?.end();
    await db?.drop();
  });

  const signIn = (password: string) =>
    made.auth.api.signInEmail({ body: { email: ADA, password } });
  const user = async () =>
    (
      await admin.query<{ id: string; confirmed: boolean }>(
        "select id, email_verified as confirmed from users",
      )
    ).rows[0];
  const tokenIn = (link = "") => new URL(link).hash.slice(1);

  /** Someone signs up with an address, theirs or not, and the link lands in its inbox. */
  let token = "";
  beforeEach(async () => {
    sent.length = 0;
    await admin.query("delete from users");
    await made.signUpWithPassword(
      { name: "Ada", email: ADA, password: PASSWORD, callbackURL: "/sign-in?next=%2Fw%2Fhome" },
      new Headers(),
    );
    token = tokenIn(sent[0]);
  });

  it("mails a link to the page, with the token where no server sees it", async () => {
    const link = new URL(sent[0] ?? "");
    expect(link.origin + link.pathname).toBe(`${BASE}/confirm-address`);
    expect(link.searchParams.get("next")).toBe("/sign-in?next=%2Fw%2Fhome");
    expect(link.search).not.toContain(token);
    // The one support resends, and the one a sign-in sends, are the same.
    const { id = "" } = (await user()) ?? {};
    const again = await made.verificationLink(id, "/sign-in");
    expect(await made.confirm.view(tokenIn(again?.url))).toMatchObject({ email: ADA });
    await expect(signIn(PASSWORD)).rejects.toMatchObject({ body: { code: "EMAIL_NOT_VERIFIED" } });
    expect(await made.confirm.view(tokenIn(sent.at(-1)))).toMatchObject({ email: ADA });
  });

  it("confirms nothing on a click, however often, by any route", async () => {
    for (let i = 0; i < 3; i++) {
      expect(await made.confirm.view(token)).toEqual({ email: ADA, madeAt: expect.any(Date) });
    }
    const old = await made.auth.handler(
      new Request(`${BASE}/api/auth/verify-email?token=${token}&callbackURL=%2F`),
    );
    expect(old.status).toBe(404);
    expect(await user()).toMatchObject({ confirmed: false });
    await expect(signIn(PASSWORD)).rejects.toMatchObject({ body: { code: "EMAIL_NOT_VERIFIED" } });
  });

  it("confirms with the account's password, once, and signs nobody in", async () => {
    expect(await made.confirm.withPassword(token, OWNERS)).toEqual({
      ok: false,
      reason: "wrong_password",
    });
    expect(await user()).toMatchObject({ confirmed: false });
    expect(await made.confirm.withPassword(token, PASSWORD)).toEqual({ ok: true, email: ADA });
    expect(await user()).toMatchObject({ confirmed: true });
    expect((await admin.query("select 1 from sessions")).rowCount).toBe(0);
    await signIn(PASSWORD);
    expect(await made.confirm.view(token)).toBeNull();
    // Nor can the link take a confirmed account over later.
    expect(await made.confirm.asOwner(token)).toBeNull();
  });

  it("still confirms when Postgres ends the first try in a deadlock", async () => {
    const deadlock = await deadlockOnce(admin, "update", "users");
    try {
      expect(await made.confirm.withPassword(token, PASSWORD)).toEqual({ ok: true, email: ADA });
      expect(await deadlock.writes()).toBe(2);
    } finally {
      await deadlock.end();
    }
    expect(await user()).toMatchObject({ confirmed: true });
  });

  it("gives an owner who didn't make the account their own password, and ends the other", async () => {
    const reset = (await made.confirm.asOwner(token)) ?? "";
    expect(await user()).toMatchObject({ confirmed: false });
    expect(await made.resets.view(reset)).toMatchObject({ email: ADA, takeOver: {} });
    expect(await made.resets.reset(reset, OWNERS, new Set(), new Headers())).toMatchObject({
      ok: true,
    });
    expect(await user()).toMatchObject({ confirmed: true });
    await expect(signIn(PASSWORD)).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    await signIn(OWNERS);
    expect(await made.confirm.withPassword(token, PASSWORD)).toMatchObject({ reason: "expired" });
  });

  it("ends with a password set since, by the server's operator say", async () => {
    // A link is dated in whole seconds.
    await new Promise((r) => setTimeout(r, 1100));
    const operators = await issuePasswordReset(drizzle(admin), ADA, { mailed: false });
    expect(
      await made.resets.reset(operators?.token ?? "", OWNERS, new Set(), new Headers()),
    ).toMatchObject({ ok: true, tookOver: null });
    expect(await user()).toMatchObject({ confirmed: false });
    expect(await made.confirm.view(token)).toBeNull();
    expect(await made.confirm.asOwner(token)).toBeNull();
    expect(await made.confirm.withPassword(token, OWNERS)).toMatchObject({ reason: "expired" });
    // Signing in with it sends another, which works.
    await expect(signIn(OWNERS)).rejects.toMatchObject({ body: { code: "EMAIL_NOT_VERIFIED" } });
    expect(await made.confirm.withPassword(tokenIn(sent.at(-1)), OWNERS)).toMatchObject({
      ok: true,
    });
  });

  it("leaves an account its owner ignores unconfirmed, so Google still asks", async () => {
    await made.confirm.view(token);
    const back = await trip(made, "google", { sub: "g-ada", email: ADA, vouched: true });
    expect(back.location).toBe(`${BASE}/sign-in/account`);
  });

  it("takes only its own links", async () => {
    const { id: userId = "" } = (await user()) ?? {};
    const claims = { email: ADA, userId };
    for (const bad of [
      "",
      "x",
      `${token}x`,
      await signJWT(claims, "another-secret-that-is-32-characters-long"),
      await signJWT(claims, SECRET, -1),
      await signJWT({ email: ADA }, SECRET),
      await signJWT({ ...claims, email: "else@example.com" }, SECRET),
      await signJWT({ ...claims, updateTo: "else@example.com" }, SECRET),
    ]) {
      expect(await made.confirm.view(bad), bad).toBeNull();
      expect(await made.confirm.asOwner(bad)).toBeNull();
      expect(await made.confirm.withPassword(bad, PASSWORD)).toMatchObject({ reason: "expired" });
    }
    expect(await user()).toMatchObject({ confirmed: false });
  });
});
