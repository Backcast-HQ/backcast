import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { issueSetupCode } from "@backcast/db";
import pg from "pg";
import { expectAccessible, lastMailTo, openMenu, screenshot } from "../e2e/support.ts";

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

/** Makes acme, as the owner's, in a context of its own. */
async function createAcme(browser: Browser, shared: string, acme: string): Promise<void> {
  const context = await browser.newContext({ baseURL: shared });
  const page = await context.newPage();
  await signUpOrIn(page);
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("Acme");
  await page.getByLabel("Address").fill("acme");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(`${acme}/`);
  await context.close();
}

/**
 * Answers the browser's trip to Google as Google would after the person agreed: back to the
 * redirect URI with the state and a code. e2e/fake-google-sign-in.mjs, loaded into the app, trades
 * the code for `email`.
 */
async function fakeGoogle(page: Page, email: string, shared: string): Promise<void> {
  await page.route("https://accounts.google.com/**", async (route) => {
    const asked = new URL(route.request().url());
    const back = new URL(asked.searchParams.get("redirect_uri") ?? "");
    // Google's callback stays on the shared host, whichever host the sign-in started on.
    expect(`${back.origin}${back.pathname}`).toBe(`${shared}/api/auth/callback/google`);
    back.searchParams.set("state", asked.searchParams.get("state") ?? "");
    back.searchParams.set("code", `e2e-sign-in.${Buffer.from(email).toString("base64url")}`);
    await route.fulfill({ status: 302, headers: { location: back.href } });
  });
}

/**
 * Sends a connector's sign-in back from Google refused. The start route answers with a redirect to
 * Google, which the browser would follow unseen, so the spec makes that request itself, keeps the
 * cookie it sets, and sends the browser on to the callback as Google would.
 */
async function refuseConnectorSignIn(page: Page, shared: string): Promise<void> {
  const sharedURL = new URL(shared);
  await page.route("**/api/connect/start/**", async (route) => {
    const asked = new URL(route.request().url());
    // (Its hop from the workspace's host to the shared one is proxy.ts's, checked in
    // test/proxy.test.ts: Node can't reach the workspace's host to see it here.)
    // Node can't resolve the test domain: the app's own address, which it serves as the shared host.
    const start = new URL(`${asked.pathname}${asked.search}`, `http://127.0.0.1:${sharedURL.port}`);
    const res = await route.fetch({ url: start.href, maxRedirects: 0 });
    for (const header of res.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie")) {
      const [pair = "", ...attributes] = header.value.split(";");
      const [name = "", value = ""] = pair.trim().split("=");
      const path =
        attributes
          .map((a) => a.trim())
          .find((a) => /^path=/i.test(a))
          ?.slice(5) ?? "/";
      await page.context().addCookies([{ name, value, domain: sharedURL.hostname, path }]);
    }
    const google = new URL(res.headers().location ?? "");
    expect(google.origin).toBe("https://accounts.google.com");
    const back = new URL(google.searchParams.get("redirect_uri") ?? "");
    expect(back.origin).toBe(shared);
    back.searchParams.set("state", google.searchParams.get("state") ?? "");
    back.searchParams.set("error", "access_denied");
    await route.fulfill({ status: 302, headers: { location: back.href } });
  });
}

/** Invited people's addresses, one per run and project. */
const INVITEE_DOMAIN = "invitees.subdomains.e2e.test";

test.beforeEach(async () => {
  await asSystem(async (client) => {
    await client.query("delete from workspaces where slug = any($1)", [SLUGS]);
    await client.query("delete from users where email like $1", [`%@${INVITEE_DOMAIN}`]);
  });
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
  await createAcme(browser, shared, workspace("acme"));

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

test("Google sign-in started from a workspace's page comes back to it, and nowhere else", async ({
  browser,
  baseURL,
}, info) => {
  const { shared, workspace } = hosts(baseURL);
  await createAcme(browser, shared, workspace("acme"));
  // Better Auth links a Google sign-in to an existing account only once its address is verified,
  // which a password sign-up doesn't do; an operator's would be, through an invitation's email.
  await asSystem((client) =>
    client.query("update users set email_verified = true where email = $1", [OWNER.email]),
  );
  const context = await browser.newContext({
    baseURL: shared,
    viewport: info.project.use.viewport ?? { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  await fakeGoogle(page, OWNER.email, shared);
  await page.goto(`${workspace("acme")}/brands/new`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
  await page.getByRole("button", { name: "Continue with Google" }).click();
  // Google's callback is on the shared host; the sign-in returns to the page it started from.
  await expect(page).toHaveURL(`${workspace("acme")}/brands/new`);
  await expect(page.getByRole("heading", { level: 1, name: "Add a brand" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "subdomains-google-return");

  // A forged return target is dropped before the trip to Google: back home, on the domain.
  for (const next of ["http://evil.example/", "http://acme.backcast.test.evil.example/"]) {
    await context.clearCookies();
    // The page drops it before the form, so it goes in the form here, as a forged post would.
    await page.goto("/sign-in");
    const google = page.getByRole("button", { name: "Continue with Google" });
    await expect(google).toBeEnabled();
    await page.locator("form", { has: google }).evaluate((form, value) => {
      const input = document.createElement("input");
      Object.assign(input, { type: "hidden", name: "next", value });
      form.append(input);
    }, next);
    const sent = page.waitForRequest((r) => r.method() === "POST" && r.url().includes("/sign-in"));
    await google.click();
    expect((await sent).postData() ?? "").toContain(next);
    // Through Google and back, signed in, on one of the domain's own hosts.
    await expect(page).not.toHaveURL(/\/sign-in|accounts\.google\.com/);
    expect(new URL(page.url()).hostname, next).toMatch(/^[a-z0-9-]+\.backcast\.test$/);
  }
  await context.close();
});

test("connecting a Google account returns to the workspace's host", async ({
  browser,
  baseURL,
}, info) => {
  const { shared, workspace } = hosts(baseURL);
  await createAcme(browser, shared, workspace("acme"));
  const context = await browser.newContext({
    baseURL: workspace("acme"),
    viewport: info.project.use.viewport ?? { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  await page.goto(`${shared}/sign-in`);
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${workspace("acme")}/`);
  await page.goto("/brands/new");
  await page.getByLabel("Brand name").fill("Subdomain Brand");
  await page.getByRole("radio", { name: /Lead generation/ }).check();
  await page.getByRole("button", { name: "Add brand" }).click();
  await expect(page).toHaveURL(new RegExp(`^${workspace("acme")}/b/[0-9a-f-]{36}$`));
  const brand = new URL(page.url()).pathname;

  // The assistant answers where its pages are. It isn't set up here, so it says so: a call sent on
  // to the shared host would be refused as another site's instead.
  const asked = await page.evaluate(
    async (body) => {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: res.status, url: res.url, text: await res.text() };
    },
    { slug: "acme", brandId: brand.split("/").pop(), conversationId: null, question: "Hello" },
  );
  expect(asked.status, asked.text).toBe(200);
  expect(new URL(asked.url).origin).toBe(workspace("acme"));

  // The connector's start and callback stay on the shared host; the state names the workspace.
  await refuseConnectorSignIn(page, shared);
  await page.goto(`${brand}/connections/new?provider=ga4`);
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page).toHaveURL(
    `${workspace("acme")}${brand}/connections/new?provider=ga4&oauth=denied`,
  );
  await context.close();
});

test("an invitation links to the workspace's own host, and joining it opens no other", async ({
  browser,
  baseURL,
}, info) => {
  const { shared, workspace } = hosts(baseURL);
  const acme = workspace("acme");
  await createAcme(browser, shared, acme);
  const viewport = info.project.use.viewport ?? { width: 1280, height: 900 };
  const ownerContext = await browser.newContext({ baseURL: acme, viewport });
  const page = await ownerContext.newPage();
  await page.goto(`${shared}/sign-in`);
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${acme}/`);

  const invitee = `${info.project.name}-${Date.now().toString(36)}@${INVITEE_DOMAIN}`;
  await page.goto("/settings/members");
  const dialog = page.getByRole("dialog", { name: "Invite someone" });
  await expect(async () => {
    await page.getByRole("button", { name: "Invite someone" }).click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByLabel("Email", { exact: true }).fill(invitee);
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  const sent = page.getByRole("dialog", { name: `Invitation emailed to ${invitee}` });
  await expect(sent).toBeVisible();
  const link = (await sent.getByTestId("invite-link").textContent()) ?? "";
  // On the workspace's own host, in the dialog and in the email.
  expect(link).toMatch(new RegExp(`^${acme}/invite/[A-Za-z0-9_-]{43}$`));
  expect(await lastMailTo(invitee)).toContain(link);
  await expectAccessible(page);
  await screenshot(page, info, "subdomains-invited");
  await ownerContext.close();

  // The invited person follows it: accepted on the shared host, then into acme.
  const theirs = await browser.newContext({ baseURL: shared, viewport });
  const them = await theirs.newPage();
  await them.goto(link);
  await expect(them).toHaveURL(new RegExp(`^${shared}/invite/`));
  await them.getByRole("link", { name: "Create your account with a password" }).click();
  await them.getByLabel("Your name").fill("Invited Person");
  await them.getByLabel("Password").fill("e2e-only-password-not-secret");
  await them.getByRole("button", { name: "Create account" }).click();
  await them.getByRole("button", { name: "Join Acme" }).click();
  await expect(them).toHaveURL(`${acme}/`);
  await expect(them.getByRole("heading", { level: 1, name: "Brands" })).toBeVisible();

  // A member of acme only: beta's host is a 404 to them.
  await asSystem((client) =>
    client.query("insert into workspaces (id, name, slug) values ($1, 'Beta', 'beta')", [
      randomUUID(),
    ]),
  );
  const beta = await them.goto(`${workspace("beta")}/`);
  expect(beta?.status()).toBe(404);
  await theirs.close();
});

test("the shared host's address can't be taken by a workspace", async ({ page, baseURL }) => {
  const { shared } = hosts(baseURL);
  await signUpOrIn(page);
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("App");
  await page.getByLabel("Address").fill(new URL(shared).hostname.split(".")[0] ?? "");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.locator("#form-error")).toContainText("kept for signing in");
  await expect(page).toHaveURL(`${shared}/workspaces/new`);
});

test("names mail, DNS and browsers look up can't be taken by a workspace", async ({
  page,
  baseURL,
}, info) => {
  const { shared } = hosts(baseURL);
  await signUpOrIn(page);
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("World Wide Web");
  await page.getByLabel("Address").fill("www");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.locator("#form-error")).toContainText(
    "That address is reserved for email and web services. Try another.",
  );
  await expect(page).toHaveURL(`${shared}/workspaces/new`);
  await expect(page.getByLabel("Address")).toHaveValue("www");
  await expectAccessible(page);
  await screenshot(page, info, "subdomains-reserved-address");
});
