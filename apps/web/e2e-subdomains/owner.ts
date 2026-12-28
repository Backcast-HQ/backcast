// The first account on these checks' database, which starts empty: whichever spec runs first makes it,
// and every spec can count on it after. It takes the install's setup code; everyone else, an invitation.
import { expect, type Page } from "@playwright/test";
import { issueSetupCode } from "@backcast/db";
import pg from "pg";

/** The account these specs use. Test-only, on a database of its own. */
export const OWNER = {
  name: "Subdomain Owner",
  email: "owner@subdomains.e2e.test",
  password: "e2e-only-password-not-secret",
} as const;
/** Runs `fn` as backcast_system on this run's database, for setup no page offers. */
export async function asSystem<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_SYSTEM_URL;
  if (!url) throw new Error("DATABASE_SYSTEM_URL must be set for the subdomain checks");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Signs the owner up, the first account on this database, or in when an earlier run did. */
export async function signUpOrIn(page: Page): Promise<void> {
  // The first account needs the setup code, which is only in the web app's log: a fresh one
  // replaces it, as a restart would. Null when an earlier run made the account.
  const setupCode = await asSystem((client) => issueSetupCode(client));
  await page.goto("/sign-up");
  if (setupCode) await page.getByLabel("Setup code").fill(setupCode);
  await page.getByLabel("Your name").fill(OWNER.name);
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Create account" }).click();
  // Signed in: the workspace list, or the one workspace it opens.
  const signedIn = page.getByRole("heading", { level: 1, name: /^(Workspaces|Brands)$/ });
  const refused = page.locator("#form-error");
  await expect(signedIn.or(refused)).toBeAttached();
  if (await refused.isVisible()) {
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(OWNER.email);
    await page.getByLabel("Password").fill(OWNER.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(signedIn).toBeAttached();
  }
  // Past the first-login walkthrough (e2e/walkthrough.spec.ts covers it), so it never covers the
  // pages these specs use.
  await asSystem((client) =>
    client.query("update users set walkthrough_seen_at = now() where email = $1", [OWNER.email]),
  );
}
