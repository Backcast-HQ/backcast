// People and providers for the sign-in checks (ADR 0065). Each person is named for the spec and the
// project, in a workspace of their own, so specs side by side never touch each other's.
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { expect, test as base, type Page } from "@playwright/test";
import { systemQuery } from "./cleanup.ts";
import { clearMailTo, lastMailTo } from "./support.ts";

export const PASSWORD = "e2e-only-first-password";
export const NEW_PASSWORD = "e2e-only-second-password";

const EXPECTED = [
  // An answer that's meant to be a refusal, which the browser logs itself.
  "Failed to load resource",
  // In development, on a page that isn't found: React draws the root layout again, theme script and all.
  "Encountered a script tag while rendering React component.",
];

/**
 * A test that fails when anything in its browser logs an error: React says so when a page doesn't match
 * what the server sent, which nobody would otherwise see.
 */
export const test = base.extend<{ quietConsole: undefined }>({
  quietConsole: [
    async ({ context }, use) => {
      const errors: string[] = [];
      const log = (page: Page | null, what: string, from: string) =>
        errors.push(`on ${page?.url() ?? "a page that's gone"}\n${what}\nfrom ${from}`);
      context.on("console", (m) => {
        if (m.type() !== "error" || EXPECTED.some((known) => m.text().startsWith(known))) return;
        const { url, line, column } = m.location();
        log(m.page(), m.text(), `${url}:${line}:${column}`);
      });
      context.on("weberror", (e) => {
        const error = e.error();
        log(e.page(), error.stack ?? String(error), "an error nothing caught");
      });
      await use(undefined);
      // All of it in the message, which every report shows, and not only in a diff that's cut short.
      expect(errors.length, `console errors:\n\n${errors.join("\n\n")}\n`).toBe(0);
    },
    { auto: true },
  ],
});

export interface Person {
  email: string;
  userId: string;
  workspaceId: string;
  slug: string;
}

/**
 * Someone with an account, in a workspace called "Harbor <tag>" they own. Their address isn't
 * confirmed unless `confirmed`, and `password: null` leaves them with no way in at all. `left` gives
 * the account an API key, a share link and an open invitation.
 */
export async function makePerson(
  project: string,
  tag: string,
  {
    password = PASSWORD,
    confirmed = false,
    left = false,
  }: { password?: string | null; confirmed?: boolean; left?: boolean } = {},
): Promise<Person> {
  const slug = `e2e-si-${tag}-${project}`;
  // New each time: the hourly limits on emailed links count by address, and outlive a run.
  const email = `${slug}-${Date.now().toString(36)}@example.com`;
  const [userId, workspaceId, brandId] = [randomUUID(), randomUUID(), randomUUID()];
  await systemQuery("delete from workspaces where slug = $1", [slug]);
  await systemQuery("delete from users where email like $1", [`${slug}-%@example.com`]);
  await systemQuery(
    // With no way in and never confirmed, it's as an identity provider makes one (ADR 0064).
    `insert into users (id, email, name, email_verified, made_by_provider, walkthrough_seen_at)
     values ($1, $2, 'Sam Rivera', $3, $4, now())`,
    [userId, email, confirmed, !password && !confirmed],
  );
  if (password) {
    await systemQuery(
      `insert into accounts (user_id, account_id, provider_id, password)
       values ($1::uuid, $1::text, 'credential', $2)`,
      [userId, await hashPassword(password)],
    );
  }
  await systemQuery("insert into workspaces (id, name, slug) values ($1, $2, $3)", [
    workspaceId,
    `Harbor ${tag}`,
    slug,
  ]);
  await systemQuery(
    "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner')",
    [workspaceId, userId],
  );
  if (left) {
    await systemQuery(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'Harbor', 'UTC', 'USD')`,
      [workspaceId, brandId],
    );
    const id = () => randomUUID().replaceAll("-", "").slice(0, 16);
    for (const name of ["Looker", "Old laptop"]) {
      await systemQuery(
        `insert into api_keys (workspace_id, key_id, name, secret_hash, created_by)
         values ($1, $2, $3, repeat('0', 64), $4)`,
        [workspaceId, id(), name, userId],
      );
    }
    await systemQuery(
      `insert into invitations (workspace_id, id, email, role, token_hash, invited_by, expires_at)
       values ($1, gen_random_uuid(), $2, 'admin', $3, $4, now() + interval '1 day')`,
      [workspaceId, `second-${email}`, id().repeat(4), userId],
    );
  }
  return { email, userId, workspaceId, slug };
}

export async function removePerson({ email, slug }: Person): Promise<void> {
  clearMailTo(email);
  await systemQuery("delete from workspaces where slug = $1", [slug]);
  await systemQuery("delete from users where email = $1", [email]);
}

/** The ways someone has in, by the provider's name in the database. */
export async function waysOf({ userId }: Person): Promise<string[]> {
  const { rows } = await systemQuery<{ provider_id: string }>(
    "select provider_id from accounts where user_id = $1 order by 1",
    [userId],
  );
  return rows.map((r) => r.provider_id);
}

/** The names of the API keys someone made that still work. */
export async function keysOf({ userId }: Person): Promise<string[]> {
  const { rows } = await systemQuery<{ name: string }>(
    "select name from api_keys where created_by = $1 and revoked_at is null order by 1",
    [userId],
  );
  return rows.map((r) => r.name);
}

/**
 * Answers the browser's trips to Google and Microsoft as they would after the person agreed: back to
 * the redirect address with the state and a code, which e2e/fake-google-sign-in.mjs, loaded into the
 * app, trades for `email`. `vouched: false` is a provider that hasn't checked whose the address is.
 */
export async function agreeAs(
  page: Page,
  email: string,
  { vouched = true }: { vouched?: boolean } = {},
): Promise<void> {
  await page.unrouteAll();
  await page.route(/^https:\/\/(accounts\.google|login\.microsoftonline)\.com\//, async (route) => {
    const asked = new URL(route.request().url());
    const back = new URL(asked.searchParams.get("redirect_uri") ?? "");
    back.searchParams.set("state", asked.searchParams.get("state") ?? "");
    const code = `e2e-sign-in.${Buffer.from(email).toString("base64url")}`;
    back.searchParams.set("code", vouched ? code : `${code}.unvouched`);
    await route.fulfill({ status: 302, headers: { location: back.href } });
  });
}

/** Signs in with a password, from the sign-in page, and expects to be let in. */
export async function signInWith(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
}

/** The link to `path` in the newest email to `to`. */
export async function linkIn(to: string, path: string): Promise<string> {
  const raw = await lastMailTo(to);
  const link = new RegExp(`https?://[^\\s"<>]+${path}[^\\s"<>]*#[^\\s"<>]+`).exec(raw)?.[0];
  if (!link) throw new Error(`no link to ${path} in the email to ${to}`);
  return link.replace(/&amp;/g, "&");
}
