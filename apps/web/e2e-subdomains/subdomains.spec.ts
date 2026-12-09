import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { expectAccessible, openMenu, screenshot } from "../e2e/support.ts";

// Workspace subdomains end to end (playwright.subdomains.config.ts): sign up on the shared host,
// create a workspace, land on its own host still signed in, and stay out of one you're not in.

/** The account these specs use. Test-only, on a database of its own. */
const OWNER = {
  name: "Subdomain Owner",
  email: "owner@subdomains.e2e.test",
  password: "e2e-only-password-not-secret",
} as const;
const SLUGS = ["acme", "beta"] as const;

/** The shared host's origin, and a workspace's on the same domain and port. */
function hosts(baseURL: string | undefined) {
  const shared = new URL(baseURL ?? "");
  const domain = shared.hostname.split(".").slice(1).join(".");
  const port = shared.port ? `:${shared.port}` : "";
  return {
    shared: shared.origin,
    workspace: (slug: string) => `${shared.protocol}//${slug}.${domain}${port}`,
  };
}

/** Runs `fn` as backcast_system on this run's database, for setup no page offers. */
async function asSystem<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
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
async function signUpOrIn(page: Page): Promise<void> {
  await page.goto("/sign-up");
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
}

test.beforeEach(async () => {
  await asSystem((client) => client.query("delete from workspaces where slug = any($1)", [SLUGS]));
});

test("one sign-in on the shared host opens a workspace on its own subdomain", async ({
  page,
  baseURL,
}, info) => {
  const { shared, workspace } = hosts(baseURL);
  await signUpOrIn(page);
  await expect(page).toHaveURL(new RegExp(`^${shared}/`));

  await page.goto("/workspaces/new");
  await expect(page.getByText(/Used in links, as address\.backcast\.test/)).toBeVisible();
  await page.getByLabel("Workspace name").fill("Acme");
  await page.getByLabel("Address").fill("acme");
  await page.getByRole("button", { name: "Create workspace" }).click();

  // Its own host, at "/", and still signed in: the session cookie is on the parent domain.
  await expect(page).toHaveURL(`${workspace("acme")}/`);
  await expect(page.getByRole("heading", { level: 1, name: "Brands" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "subdomain-workspace");

  // Links inside the workspace stay on its host, without /w/acme.
  await page.goto(`${workspace("acme")}/brands/new`);
  await expect(page.getByRole("heading", { level: 1, name: "Add a brand" })).toBeVisible();
  await expect(page).toHaveURL(`${workspace("acme")}/brands/new`);

  // An old /w/<slug> link goes to the workspace's host, from the shared host or another's.
  await page.goto(`${shared}/w/acme/brands/new`);
  await expect(page).toHaveURL(`${workspace("acme")}/brands/new`);
  await page.goto(`${workspace("beta")}/w/acme`);
  await expect(page).toHaveURL(`${workspace("acme")}/`);
});

test("a workspace's host refuses someone who isn't in it, and says nothing more", async ({
  page,
  baseURL,
}) => {
  const { workspace } = hosts(baseURL);
  await signUpOrIn(page);
  // beta exists, but the owner isn't a member.
  await asSystem((client) =>
    client.query("insert into workspaces (id, name, slug) values ($1, 'Beta', 'beta')", [
      randomUUID(),
    ]),
  );
  const beta = await page.goto(`${workspace("beta")}/`);
  expect(beta?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Brands" })).toHaveCount(0);
  // The same answer as a workspace that doesn't exist.
  const nobody = await page.goto(`${workspace("nobody-here")}/`);
  expect(nobody?.status()).toBe(404);
  // A host no workspace could have: a plain 404, not the sign-in page.
  const deep = await page.goto(`${workspace("a.b")}/`);
  expect(deep?.status()).toBe(404);
  await expect(page.getByLabel("Password")).toHaveCount(0);
});

test("signed out, a workspace's page goes to sign-in on the shared host, and back after", async ({
  browser,
  baseURL,
}, info) => {
  const { shared, workspace } = hosts(baseURL);
  // Make sure acme exists, as the owner's.
  const setupContext = await browser.newContext({ baseURL: shared });
  const setup = await setupContext.newPage();
  await signUpOrIn(setup);
  await setup.goto("/workspaces/new");
  await setup.getByLabel("Workspace name").fill("Acme");
  await setup.getByLabel("Address").fill("acme");
  await setup.getByRole("button", { name: "Create workspace" }).click();
  await expect(setup).toHaveURL(`${workspace("acme")}/`);
  await setupContext.close();

  const context = await browser.newContext({
    baseURL: shared,
    viewport: info.project.use.viewport ?? { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  await page.goto(`${workspace("acme")}/brands/new`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
  await expectAccessible(page);
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${workspace("acme")}/brands/new`);
  await expect(page.getByRole("heading", { level: 1, name: "Add a brand" })).toBeVisible();

  // Signing out on the workspace's host signs out everywhere.
  const phone = (page.viewportSize()?.width ?? 1280) < 1024;
  const menu = phone ? await openMenu(page) : page;
  await menu.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in`));
  await page.goto(`${workspace("acme")}/`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in`));
  await context.close();
});

test("an old session cookie doesn't loop, and sign-in won't send anyone off the domain", async ({
  browser,
  baseURL,
}, info) => {
  const { shared, workspace } = hosts(baseURL);
  // A live session, to plant under Better Auth's own name as a host-only cookie: what someone
  // signed in before the setting was turned on holds. Better Auth signs the value, not the name.
  const setupContext = await browser.newContext({ baseURL: shared });
  await signUpOrIn(await setupContext.newPage());
  const live = (await setupContext.cookies()).find((c) => c.name.endsWith(".session_token"));
  expect(live?.name).toBe("backcast-shared.session_token");
  await setupContext.close();
  const context = await browser.newContext({
    baseURL: shared,
    viewport: info.project.use.viewport ?? { width: 1280, height: 900 },
  });
  await context.addCookies([
    { name: "better-auth.session_token", value: live?.value ?? "", url: shared },
  ]);
  const page = await context.newPage();
  // Signed out on the workspace's host, and on the shared one too: the form, not a loop.
  await page.goto(`${workspace("acme")}/`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
  await expect(page.getByLabel("Password")).toBeVisible();

  // Return targets off the domain, or dressed up as one of its hosts, go home instead. The page
  // drops them before the form, so they're put in the form here, as a forged post would.
  for (const next of ["http://evil.example/", "http://acme.backcast.test.evil.example/"]) {
    await context.clearCookies();
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(OWNER.email);
    await page.getByLabel("Password").fill(OWNER.password);
    await page.locator("form:has(input[type=password])").evaluate((form, value) => {
      const input = document.createElement("input");
      Object.assign(input, { type: "hidden", name: "next", value });
      form.append(input);
    }, next);
    const sent = page.waitForRequest((r) => r.method() === "POST" && r.url().includes("/sign-in"));
    await page.getByRole("button", { name: "Sign in" }).click();
    // The forged target did reach the server.
    expect((await sent).postData() ?? "").toContain(next);
    await expect(page).not.toHaveURL(/\/sign-in/);
    expect(new URL(page.url()).hostname, next).toMatch(/^[a-z0-9-]+\.backcast\.test$/);
  }
  await context.close();
});
