import { randomUUID } from "node:crypto";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { assertionXml, encode, makeKeys, responseXml, sign } from "@backcast/auth/test-idp";
import { ssoServiceProvider } from "@backcast/db";
import { hashPassword } from "better-auth/crypto";
import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import type { AddressInfo } from "node:net";
import { inflateRawSync } from "node:zlib";
import { agreeAs, linkIn, test } from "../e2e/sign-in-fixtures.ts";
import {
  appMenu,
  closeFirstWalkthrough,
  clearMailTo,
  expectAccessible,
  expectNoPolicyViolations,
  screenshot,
  toast,
} from "../e2e/support.ts";
import { asSystem } from "../e2e-subdomains/owner.ts";
import { E2E_SSO } from "../playwright.sso.config.ts";
import { E2E_CUSTOM } from "../playwright.subdomains.config.ts";

// Signing in through a workspace's identity provider (ADR 0064) in a browser: from an address, to the
// provider, and back signed in to that workspace alone. The provider is a server in this file, which
// sends what a real one would.

const IDP = "https://idp.customer.test";
const SLUG = "e2e-sso-customer";
const OTHER_SLUG = "e2e-sso-other";
const other = randomUUID();
const keys = makeKeys();
const ADA = "ada@customer.test";

function origins(baseURL: string | undefined) {
  const shared = new URL(baseURL ?? "");
  return {
    shared: shared.origin,
    own: `http://${SLUG}.backcast.test:${shared.port}`,
    other: `http://${OTHER_SLUG}.backcast.test:${shared.port}`,
    custom: `http://${E2E_CUSTOM.host}:${shared.port}`,
  };
}

/** Whom the provider signs in, and what it has been asked, for the test that's running. */
const idp = { email: ADA, shared: "", asked: [] as string[], port: 0 };

/** What it answers a sign-in with, the way providers do: a page that posts a signed response. */
function answer(asked: URL): string {
  const sp = ssoServiceProvider(E2E_SSO.providerId, { BACKCAST_BASE_URL: idp.shared });
  const request = inflateRawSync(
    Buffer.from(asked.searchParams.get("SAMLRequest") ?? "", "base64"),
  ).toString();
  const id = /ID="([^"]+)"/.exec(request)?.[1] ?? "";
  const assertion = assertionXml({
    issuer: IDP,
    email: idp.email,
    audience: sp.entityId,
    recipient: sp.acsUrl,
    inResponseTo: id,
  });
  const body = encode(responseXml(sign(assertion, keys), { inResponseTo: id }));
  return `<form method="post" action="${sp.acsUrl}"><input type="hidden" name="SAMLResponse" value="${body}"><input type="hidden" name="RelayState" value="https://evil.test/"></form><script>document.forms[0].submit()</script>`;
}

// The provider is a server of its own, under a name Chromium maps to this machine. People are sent to
// it over https, which it must be. Its page is on a plain http port beside that: Chrome stops an https
// page from posting to plain http, which this app is here and no real install is.
const answers = createServer((request, response) => {
  response.setHeader("content-type", "text/html");
  response.end(answer(new URL(request.url ?? "", IDP)));
});
const door = createSecureServer(
  { key: keys.privateKey, cert: keys.certificate },
  (request, response) => {
    idp.asked.push(request.url ?? "");
    const { port } = answers.address() as AddressInfo;
    const host = new URL(IDP).hostname;
    response.writeHead(302, { location: `http://${host}:${port}${request.url ?? ""}` }).end();
  },
);
test.beforeAll(async () => {
  await new Promise<void>((done) => answers.listen(0, "127.0.0.1", done));
  await new Promise<void>((done) => door.listen(0, "127.0.0.1", done));
  idp.port = (door.address() as AddressInfo).port;
});
test.afterAll(() => {
  answers.close();
  door.close();
});

/** Sets the provider to sign in `email`, and returns what it's asked from here on. */
function provider(shared: string, email: string): string[] {
  Object.assign(idp, { email, shared, asked: [] });
  return idp.asked;
}

test.beforeEach(async () => {
  await asSystem(async (c) => {
    await c.query("delete from workspaces where id = $1 or slug = any($2)", [
      E2E_SSO.workspaceId,
      [SLUG, OTHER_SLUG],
    ]);
    await c.query("delete from users where email like '%@customer.test'");
    // Several tests ask for a new password for one address, which may ask only so often.
    await c.query("delete from rate_limits");
    await c.query(
      "insert into workspaces (id, name, slug) values ($1, 'Customer', $2), ($3, 'Other', $4)",
      [E2E_SSO.workspaceId, SLUG, other, OTHER_SLUG],
    );
    // An account from before, in both workspaces, one of which is nothing to do with its provider.
    await c.query(
      `insert into users (id, email, name, made_by_provider, walkthrough_seen_at)
       values (gen_random_uuid(), $1, 'Ada', true, now())`,
      [ADA],
    );
    await c.query(
      `insert into memberships (workspace_id, user_id, role)
       select w, id, 'admin' from users, unnest($2::uuid[]) as w where email = $1`,
      [ADA, [E2E_SSO.workspaceId, other]],
    );
    await c.query(
      `insert into sso_providers
         (id, workspace_id, registered_by, entity_id, sso_url, certificate, default_role)
       values ($1, $2, '@backcast/e2e-host', $3, $4, $5, 'member')`,
      [E2E_SSO.providerId, E2E_SSO.workspaceId, IDP, `${IDP}:${idp.port}/sso`, keys.certificate],
    );
    await c.query(
      "insert into sso_domains (domain, workspace_id, provider_id) values ($1, $2, $3)",
      [E2E_SSO.domain, E2E_SSO.workspaceId, E2E_SSO.providerId],
    );
  });
});

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
async function giveAddress(page: Page, email: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}

test("an address goes to its organization's sign-in, and comes back to that workspace alone", async ({
  page,
  context,
  baseURL,
}, info: TestInfo) => {
  const { shared, own, other: elsewhere } = origins(baseURL);
  const asked = provider(shared, ADA);
  await page.goto(`${own}/health?x=1`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await expectAccessible(page);
  await screenshot(page, info, "sso-email-first");
  await giveAddress(page, ADA);
  await expect(page).toHaveURL(`${own}/health?x=1`);
  await expect(heading(page, "Health")).toBeVisible();
  await expectNoPolicyViolations(page);
  // The provider heard which install asked, and not where in it the person was going.
  expect(asked).toHaveLength(1);
  expect(asked[0]).not.toContain("health");
  expect(asked[0]).not.toContain("RelayState");

  // This workspace is all of it: no full sign-in on any host, no list, and the other is closed.
  const names = (await context.cookies()).map((c) => c.name);
  expect(names).not.toContain("backcast-shared.session_token");
  const menu = await appMenu(page);
  await expect(menu.getByText(ADA)).toBeVisible();
  await expect(menu.getByText("(workspace list)")).toHaveCount(0);
  // The host's pages know them, so its links are here.
  await expect(menu.getByRole("link", { name: "Billing" })).toBeVisible();
  await page.goto(`${elsewhere}/`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
  await page.goto(`${shared}/?all`);
  await expect(page).toHaveURL(`${own}/`);
  await page.goto(`${shared}/workspaces/new`);
  await expect(heading(page, "Page not found")).toBeVisible();

  // Signing out on the workspace's host ends it on the shared one.
  await page.goto(`${own}/`);
  await (await appMenu(page)).getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in`));
  await page.goto(`${own}/`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in`));
});

test("a host's own page on the shared host knows them, and gets them back from the provider", async ({
  page,
  baseURL,
}) => {
  const { shared, own } = origins(baseURL);
  provider(shared, ADA);
  const workspace = { id: E2E_SSO.workspaceId, slug: SLUG };
  // The app has no page of a host's: the endpoint itself stands for one, as an address on that host.
  const PAGE = "/api/signed-in";
  const answer = async () => JSON.parse(await page.locator("body").innerText()) as unknown;
  const ada = {
    user: { id: expect.any(String) as unknown, email: ADA, name: "Ada" },
    onlyWorkspace: workspace,
    sso: workspace,
  };
  await page.goto(`${shared}${PAGE}`);
  expect(await answer()).toBeNull();
  // By the sign-in page, with the path to come back to.
  await page.goto(`${shared}/sign-in?next=${encodeURIComponent(PAGE)}`);
  await giveAddress(page, ADA);
  await expect(page).toHaveURL(`${shared}${PAGE}`);
  expect(await answer()).toEqual(ada);

  // From the workspace's own host, where they have a session of that host's: the same person.
  await page.goto(`${own}/health`);
  await expect(heading(page, "Health")).toBeVisible();
  await page.goto(`${own}${PAGE}`);
  await expect(page).toHaveURL(`${shared}${PAGE}`);
  expect(await answer()).toEqual(ada);
  await page.goto(`${own}/`);
  await (await appMenu(page)).getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in`));
  await page.goto(`${shared}${PAGE}`);
  expect(await answer()).toBeNull();

  // Straight to the workspace's provider, for a page that knows whose it is.
  const start = new URLSearchParams({
    workspace: SLUG,
    host: new URL(shared).hostname,
    next: PAGE,
  });
  await page.goto(`${shared}/auth/sso/start?${start.toString()}`);
  await expect(page).toHaveURL(`${shared}${PAGE}`);
  expect(await answer()).toEqual(ada);
});

test("someone new gets in as a member, on the workspace's custom domain", async ({
  page,
  baseURL,
}) => {
  const { shared, custom } = origins(baseURL);
  const email = "new@customer.test";
  provider(shared, email);
  await page.goto(`${custom}/`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
  await giveAddress(page, email);
  await expect(page).toHaveURL(`${custom}/`);
  await expect(heading(page, "Brands")).toBeVisible();
  const tour = page.getByRole("dialog", { name: "How Backcast works" });
  await closeFirstWalkthrough(page, () => tour.getByRole("button", { name: "Skip" }).click());
  // The customer's own domain shows nothing of the host.
  const menu = await appMenu(page);
  await expect(menu.getByText(email)).toBeVisible();
  await expect(menu.getByRole("link", { name: "Billing" })).toHaveCount(0);
  const { rows } = await asSystem((c) =>
    c.query(
      `select m.workspace_id, m.role from memberships m join users u on u.id = m.user_id
       where u.email = $1`,
      [email],
    ),
  );
  expect(rows).toEqual([{ workspace_id: E2E_SSO.workspaceId, role: "member" }]);
});

test("an address outside the provider's domains is refused, and any other gets a password", async ({
  page,
  baseURL,
}, info) => {
  const { shared } = origins(baseURL);
  provider(shared, "owner@agency.test");
  await page.goto(`${shared}/sign-in`);
  await giveAddress(page, ADA);
  await expect(page).toHaveURL(`${shared}/sign-in?error=sso_refused`);
  await expect(page.locator("#social-error")).toContainText("Your organization's sign-in");
  await expectAccessible(page);
  await screenshot(page, info, "sso-refused");

  await giveAddress(page, "someone@elsewhere.test");
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue("someone@elsewhere.test");
  await page.goto(`${shared}/sign-in`);
  await page.getByRole("button", { name: "Sign in with a password" }).click();
  await expect(page.getByLabel("Password")).toBeVisible();
});

const PASSWORD = "e2e-only-password-not-secret";

/** Gives an account a password, as signing up with one would. */
async function givePassword(email: string): Promise<void> {
  const hash = await hashPassword(PASSWORD);
  await asSystem((c) =>
    c.query(
      `insert into accounts (user_id, account_id, provider_id, password)
       select id, id, 'credential', $2 from users where email = $1`,
      [email, hash],
    ),
  );
}

/** Someone with a password account who isn't in the workspace, their address never confirmed. */
async function outsider(email: string): Promise<void> {
  await asSystem((c) =>
    c.query(
      `insert into users (id, email, name, walkthrough_seen_at)
       values (gen_random_uuid(), $1, 'Bo', now())`,
      [email],
    ),
  );
  await givePassword(email);
}

async function givePasswordForm(page: Page, email: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

const isMember = async (email: string): Promise<boolean> =>
  (
    await asSystem((c) =>
      c.query(
        `select 1 from memberships m join users u on u.id = m.user_id
         where u.email = $1 and m.workspace_id = $2`,
        [email, E2E_SSO.workspaceId],
      ),
    )
  ).rowCount === 1;

test("an account nobody has confirmed is signed in to once first, and then the provider's sign-in joins", async ({
  page,
  baseURL,
}, info) => {
  const { shared, own } = origins(baseURL);
  const email = "bo@customer.test";
  await outsider(email);
  provider(shared, email);
  await page.goto(`${own}/health`);
  await giveAddress(page, email);
  await expect(heading(page, "Sign in to your account once first")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/auth/sso/refused");
  expect(await page.content()).not.toContain(email);
  expect(await isMember(email)).toBe(false);
  await expectAccessible(page);
  await screenshot(page, info, "sso-account-first");

  // To the password, whatever its domain; then the provider again, and on to the page asked for.
  await page.getByRole("link", { name: "Sign in to that account" }).click();
  await givePasswordForm(page, email);
  await expect(page).toHaveURL(`${own}/health`);
  await expect(heading(page, "Health")).toBeVisible();
  expect(await isMember(email)).toBe(true);
  await expectNoPolicyViolations(page);
});

test("someone who left needs an invitation", async ({ page, baseURL }, info) => {
  const { shared, own } = origins(baseURL);
  const email = "left@customer.test";
  await asSystem((c) =>
    c.query("insert into membership_departures (workspace_id, email) values ($1, $2)", [
      E2E_SSO.workspaceId,
      email,
    ]),
  );
  provider(shared, email);
  await page.goto(`${own}/`);
  await giveAddress(page, email);
  await expect(heading(page, "You need a new invitation")).toBeVisible();
  await expect(page.getByText("Ask an owner or admin of the workspace")).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "sso-needs-invitation");
  expect(await isMember(email)).toBe(false);
});

test("a link can't sign someone out and into another account without asking", async ({
  page,
  baseURL,
}, info) => {
  const { shared, own, other: elsewhere } = origins(baseURL);
  await givePassword(ADA);
  await page.goto(`${shared}/sign-in?password=1`);
  await givePasswordForm(page, ADA);
  await expect(heading(page, "Workspaces")).toBeVisible();

  // Someone else's link, to a provider that answers with an account of its own.
  const theirs = "new@customer.test";
  provider(shared, theirs);
  const link = `${shared}/auth/sso/start?workspace=${SLUG}`;
  await page.goto(link);
  await expect(heading(page, "Switch accounts?")).toBeVisible();
  const card = page.getByRole("main");
  for (const says of [ADA, theirs, "Customer"]) await expect(card).toContainText(says);
  // On once the token has left the address for the form.
  await expect(page.getByRole("button", { name: "Switch accounts" })).toBeEnabled();
  expect(new URL(page.url()).hash).toBe("");
  await expectAccessible(page);
  await screenshot(page, info, "sso-switch-accounts");
  expect(await isMember(theirs)).toBe(false);
  await page.getByRole("link", { name: "Stay signed in" }).click();
  await expect(heading(page, "Workspaces")).toBeVisible();
  await page.goto(`${elsewhere}/`);
  await expect(heading(page, "Brands")).toBeVisible();

  // Meant it: signed out of the one, and in to the other's one workspace. Until the page's scripts have
  // put the token in the form, sending it would only fail, so the button can't be pressed yet.
  let load = () => {};
  const loaded = new Promise<void>((done) => (load = done));
  await page.route("**/_next/static/**", async (route) => {
    const script = route.request().resourceType() === "script";
    if (script && page.url().includes("switch=")) await loaded;
    await route.continue();
  });
  await page.goto(link, { waitUntil: "commit" });
  // By its text, since `next dev` hides a page until its scripts have loaded.
  const over = page.locator("button", { hasText: "Switch accounts" });
  await expect(over).toBeDisabled();
  load();
  await over.click();
  await expect(page).toHaveURL(`${own}/`);
  // Their first visit opens a walkthrough, over the menu.
  await asSystem((c) =>
    c.query("update users set walkthrough_seen_at = now() where email = $1", [theirs]),
  );
  await page.reload();
  await expect((await appMenu(page)).getByText(theirs)).toBeVisible();
  await page.goto(`${elsewhere}/`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
  await expectNoPolicyViolations(page);
});

/** What the assistant's two addresses answer this page's session, for a workspace, on this host. */
async function assistant(page: Page, slug: string): Promise<{ list: number; ask: unknown[] }> {
  return page.evaluate(
    async ([s = "", brandId = ""]) => {
      const list = await fetch(`/api/assistant/conversations?slug=${s}&brandId=${brandId}`);
      const ask = await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug: s,
          brandId,
          conversationId: null,
          question: "How is it going?",
        }),
      });
      const said = await ask.text();
      return { list: list.status, ask: [ask.status, said.includes("asks for your organization")] };
    },
    // No such brand: whoever gets past the workspace is told so instead.
    [slug, randomUUID()],
  );
}

test("a workspace that asks for its provider sends a password sign-in there, but for an owner", async ({
  page,
  baseURL,
}) => {
  const { shared, own, other: elsewhere } = origins(baseURL);
  await givePassword(ADA);
  const asked = provider(shared, ADA);
  await page.goto(`${shared}/sign-in`);
  await page.getByRole("button", { name: "Sign in with a password" }).click();
  await page.getByLabel("Email").fill(ADA);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(heading(page, "Workspaces")).toBeVisible();

  // Her other workspace opens on the password; this one by way of its provider.
  await page.goto(`${elsewhere}/`);
  await expect(heading(page, "Brands")).toBeVisible();
  expect(asked).toHaveLength(0);
  // Nor does the assistant answer the password for this one, whichever host it's asked on.
  expect(await assistant(page, SLUG)).toEqual({ list: 403, ask: [403, true] });
  expect(await assistant(page, OTHER_SLUG)).toEqual({ list: 404, ask: [200, false] });
  const list = `/api/assistant/conversations?slug=${SLUG}&brandId=${randomUUID()}`;
  expect((await page.goto(`${own}${list}`))?.status()).toBe(403);
  expect(asked).toHaveLength(0);
  await page.goto(`${own}/health`);
  await expect(page).toHaveURL(`${own}/health`);
  await expect(heading(page, "Health")).toBeVisible();
  expect(asked).toHaveLength(1);
  // Having been, she's answered.
  expect(await assistant(page, SLUG)).toEqual({ list: 404, ask: [200, false] });
  // And her other one is still open: the full sign-in beside it is hers.
  await page.goto(`${elsewhere}/`);
  await expect(heading(page, "Brands")).toBeVisible();

  // An owner's password is enough.
  await page.context().clearCookies();
  await asSystem((c) =>
    c.query(
      `update memberships set role = 'owner'
       where workspace_id = $1 and user_id = (select id from users where email = $2)`,
      [E2E_SSO.workspaceId, ADA],
    ),
  );
  await page.goto(`${own}/health`);
  await page.getByRole("button", { name: "Sign in with a password" }).click();
  await page.getByLabel("Email").fill(ADA);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${own}/health`);
  expect(asked).toHaveLength(1);
  expect(await assistant(page, SLUG)).toEqual({ list: 404, ask: [200, false] });
});

/** To the page that asks for a link, from sign-in. */
async function forgot(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Sign in with a password" }).click();
  await page.getByRole("link", { name: "Forgot your password?" }).click();
}

/** From that page: gives the address back to its owner through the emailed link, with this password. */
async function resetPassword(page: Page, email: string, password: string): Promise<void> {
  clearMailTo(email);
  await expect(page).toHaveURL(/\/forgot-password(\?|$)/);
  // A cold `next dev` can load the page again as it finishes making it, and drop what was typed.
  await expect(async () => {
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Email me a link" }).click();
    await expect(page.getByTestId("check-email")).toBeVisible({ timeout: 8_000 });
  }).toPass();
  await page.goto(await linkIn(email, "/reset-password"));
  await page.getByLabel("New password").fill(password);
  await page.getByRole("button", { name: "Set password" }).click();
  await expect(page.locator("#new-password")).toBeVisible();
}

test("a new password, or Google, opens nothing a workspace keeps for its provider", async ({
  page,
  baseURL,
}, info) => {
  const { shared, own, other: elsewhere } = origins(baseURL);
  // An account the provider's workspace knows, with no way in of its own, as a provider makes one.
  const asked = provider(shared, ADA);
  await page.goto(`${shared}/sign-in`);
  await forgot(page);
  await resetPassword(page, ADA, PASSWORD);
  await page.getByLabel("Email").fill(ADA);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(heading(page, "Workspaces")).toBeVisible();
  // Her other workspace opens. This one still sends her to her organization, whatever she asks for.
  await page.goto(`${elsewhere}/`);
  await expect(heading(page, "Brands")).toBeVisible();
  expect(await assistant(page, SLUG)).toEqual({ list: 403, ask: [403, true] });
  expect(asked).toHaveLength(0);

  // Joining Google is no different: added on her account, then signed in with alone.
  await agreeAs(page, ADA);
  await page.goto(`${shared}/account`);
  await page.getByRole("button", { name: "Add Google" }).click();
  await expect(toast(page)).toContainText("You can sign in with Google from now on.");
  await page.context().clearCookies();
  await page.goto(`${shared}/sign-in`);
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(heading(page, "Workspaces")).toBeVisible();
  await page.goto(`${elsewhere}/`);
  await expect(heading(page, "Brands")).toBeVisible();
  expect(await assistant(page, SLUG)).toEqual({ list: 403, ask: [403, true] });
  expect(asked).toHaveLength(0);
  await page.goto(`${own}/health`);
  await expect(heading(page, "Health")).toBeVisible();
  expect(asked).toHaveLength(1);
  await screenshot(page, info, "sso-after-google");
});

test("a new password ends a sign-in through the provider, and its account says whose it is", async ({
  page,
  browser,
  baseURL,
}, info) => {
  const { shared, own } = origins(baseURL);
  provider(shared, ADA);
  await page.goto(`${own}/`);
  await giveAddress(page, ADA);
  await expect(heading(page, "Brands")).toBeVisible();
  // Held to the one workspace: her account says who looks after it, and changes nothing.
  await (await appMenu(page)).getByRole("link", { name: "Your account" }).click();
  await expect(page).toHaveURL(`${shared}/account`);
  await expect(page.getByText("You came in through your organization")).toBeVisible();
  await expect(page.getByRole("list", { name: "Ways to sign in" })).toHaveCount(0);
  await expectAccessible(page);
  await screenshot(page, info, "account-organization");

  // Somebody with her mailbox, in another browser.
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const theirs = await context.newPage();
  await theirs.goto(`${shared}/sign-in`);
  await forgot(theirs);
  await resetPassword(theirs, ADA, PASSWORD);
  await context.close();
  await page.goto(`${own}/`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
});

/** Refused by the organization's sign-in for the account that's there, and on to set a new password. */
async function refusedThenForgot(page: Page, own: string, email: string): Promise<void> {
  await page.goto(`${own}/health`);
  await giveAddress(page, email);
  await expect(heading(page, "Sign in to your account once first")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: "Set a new password" }).click();
}

test("someone who forgot the account their organization's sign-in refuses sets a password, and gets in", async ({
  page,
  baseURL,
}, info) => {
  const { shared, own } = origins(baseURL);
  const email = "bo@customer.test";
  await outsider(email);
  // Confirmed or not, the account has a way in, so the provider alone can't add it.
  await asSystem((c) =>
    c.query("update users set email_verified = true where email = $1", [email]),
  );
  const asked = provider(shared, email);
  await refusedThenForgot(page, own, email);
  await screenshot(page, info, "sso-forgot");
  await resetPassword(page, email, "e2e-only-another-password");
  expect(await isMember(email)).toBe(false);
  // Asked for the password, not for the organization that sent them here; then to it again, and in.
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("e2e-only-another-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${own}/health`);
  await expect(heading(page, "Health")).toBeVisible();
  expect(asked).toHaveLength(2);
  expect(await isMember(email)).toBe(true);
  await expectNoPolicyViolations(page);
});

test("a stranger who took the address first is out before the account joins anything", async ({
  page,
  browser,
  baseURL,
}) => {
  const { shared, own } = origins(baseURL);
  const email = "cy@customer.test";
  // A stranger's account with the address, signed in on a browser of theirs and still open.
  await outsider(email);
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const stranger = await context.newPage();
  await stranger.goto(`${shared}/sign-in?password=1`);
  await givePasswordForm(stranger, email);
  await expect(heading(stranger, "Workspaces")).toBeVisible();

  provider(shared, email);
  await refusedThenForgot(page, own, email);
  await resetPassword(page, email, "e2e-only-the-owners-own");
  // The new password alone has ended all the stranger had, and joined nothing.
  const left = await asSystem((c) =>
    c.query(
      `select 1 from sessions s join users u on u.id = s.user_id where u.email = $1
       union all
       select 1 from workspace_sessions s join users u on u.id = s.user_id where u.email = $1`,
      [email],
    ),
  );
  expect(left.rowCount).toBe(0);
  expect(await isMember(email)).toBe(false);
  await stranger.goto(`${shared}/`);
  await expect(stranger).toHaveURL(new RegExp(`^${shared}/sign-in`));

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("e2e-only-the-owners-own");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`${own}/health`);
  await expect(heading(page, "Health")).toBeVisible();
  expect(await isMember(email)).toBe(true);

  // Now that it opens the workspace, the stranger's old password and cookies still open nothing.
  await stranger.goto(`${own}/health`);
  await expect(stranger).toHaveURL(new RegExp(`^${shared}/sign-in`));
  await stranger.goto(`${shared}/sign-in?password=1`);
  await givePasswordForm(stranger, email);
  await expect(stranger.locator("#form-error")).toBeVisible();
  await context.close();
});
