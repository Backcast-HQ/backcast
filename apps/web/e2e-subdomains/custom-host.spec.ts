import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import pg from "pg";
import { appMenu, expectAccessible, expectNoPolicyViolations, screenshot } from "../e2e/support.ts";
import { E2E_CUSTOM } from "../playwright.subdomains.config.ts";
import { asSystem, signUpOrIn } from "./owner.ts";

// A workspace's custom domain (ADR 0063), on a host the stand-in plugin (lib/e2e-plugins.ts) says is
// the workspace with E2E_CUSTOM's id. Chromium maps *.agency.test to this machine, as it does
// *.backcast.test.

const SLUG = "e2e-frame-custom";
const OTHER_SLUG = "e2e-custom-other";

function origins(baseURL: string | undefined) {
  const shared = new URL(baseURL ?? "");
  const at = (host: string) => `http://${host}:${shared.port}`;
  return { shared: shared.origin, custom: at(E2E_CUSTOM.host), unmatched: at("new.agency.test") };
}

/** A share link to a brand's Overview, in the workspace; as the app role, which owns such writes. */
async function brandLink(workspaceId: string, brandName: string): Promise<string> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const brandId = randomUUID();
  const linkId = randomBytes(8).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  try {
    await client.query("begin");
    await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
    await client.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, $3, 'UTC', 'USD')`,
      [workspaceId, brandId, brandName],
    );
    await client.query(
      `insert into share_links (workspace_id, link_id, brand_id, view_kind, view_id, controls,
         secret_hash, token_sealed)
       values ($1, $2, $3, 'brand_overview', $3,
         '{"range":"last-28","compare":"previous_period","metric":null}', $4, 'e2e-placeholder')`,
      [workspaceId, linkId, brandId, createHash("sha256").update(secret).digest("hex")],
    );
    await client.query("commit");
  } finally {
    await client.end();
  }
  return `/r/${linkId}_${secret}`;
}

const other = randomUUID();

test.beforeEach(async () => {
  await asSystem(async (client) => {
    await client.query("delete from workspaces where slug = any($1)", [[SLUG, OTHER_SLUG]]);
    await client.query(
      "insert into workspaces (id, name, slug) values ($1, 'Orchard', $2), ($3, 'Other', $4)",
      [E2E_CUSTOM.workspaceId, SLUG, other, OTHER_SLUG],
    );
  });
});

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

test("a custom domain opens its own workspace's share links and no other's", async ({
  page,
  baseURL,
}, info) => {
  const { shared, custom, unmatched } = origins(baseURL);
  const mine = await brandLink(E2E_CUSTOM.workspaceId, "Acorn Tea");
  const theirs = await brandLink(other, "Birch Bikes");

  expect((await page.goto(`${custom}${mine}`))?.status()).toBe(200);
  await expect(heading(page, "Acorn Tea")).toBeVisible();
  // In the host's frame, its logo from the domain itself.
  await expect(page.getByRole("banner").getByRole("img", { name: "Example Agency" })).toBeVisible();
  await expect(page.getByText("Powered by")).toHaveCount(0);
  await expectAccessible(page);
  await expectNoPolicyViolations(page);
  await screenshot(page, info, "custom-domain-share-link", { fullPage: false });

  // Laid out to print too (ADR 0059), and only its own there as well.
  expect((await page.goto(`${custom}${mine}?print=1`))?.status()).toBe(200);
  await expect(page.locator('body[data-ready="true"]')).toBeAttached();
  await expect(page.getByRole("main").getByRole("img", { name: "Example Agency" })).toBeVisible();
  await expect(page.getByText("Powered by")).toHaveCount(0);
  expect((await page.goto(`${custom}${theirs}?print=1`))?.status()).toBe(404);

  expect((await page.goto(`${custom}${theirs}`))?.status()).toBe(404);
  await expect(heading(page, "This link doesn't work")).toBeVisible();
  expect(await page.content()).not.toContain("Birch");
  await expectAccessible(page);

  // Both open on the shared host, and on a host nobody has said anything about, as ever.
  for (const origin of [shared, unmatched]) {
    expect((await page.goto(`${origin}${mine}`))?.status()).toBe(200);
    expect((await page.goto(`${origin}${theirs}`))?.status()).toBe(200);
    await expect(heading(page, "Birch Bikes")).toBeVisible();
  }
});

/** An unsubscribe link from email the workspace sent outside (ADR 0059); returns its token. */
async function unsubscribeToken(workspaceId: string): Promise<string> {
  const id = randomBytes(8).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  await asSystem((client) =>
    client.query(
      `insert into outside_recipients (workspace_id, id, plugin, kind, address_hash, secret_hash)
       values ($1, $2, '@example/e2e', 'report', $3, $4)`,
      [workspaceId, id, `fp1.${randomBytes(32).toString("base64url")}`, hash(secret)],
    ),
  );
  return `${id}_${secret}`;
}

test("a custom domain opens the unsubscribe links in its own workspace's email and no other's", async ({
  page,
  baseURL,
}, info) => {
  const { shared, custom } = origins(baseURL);
  const mine = await unsubscribeToken(E2E_CUSTOM.workspaceId);
  const theirs = await unsubscribeToken(other);

  // Another workspace's: not shown, and not stopped. The shared host still opens it.
  expect((await page.goto(`${custom}/unsubscribe/${theirs}`))?.status()).toBe(404);
  await expect(heading(page, "This link doesn't work")).toBeVisible();
  const post = (origin: string) =>
    page.evaluate(
      async (url) => (await fetch(url, { method: "POST" })).status,
      `${origin}/api/unsubscribe/${theirs}`,
    );
  expect(await post(custom)).toBe(404);
  await page.goto(`${shared}/unsubscribe/${theirs}`);
  await expect(heading(page, "Stop these emails from Other?")).toBeVisible();

  // Its own, start to finish on the domain, under the host's name.
  await page.goto(`${custom}/unsubscribe/${mine}`);
  await expect(heading(page, "Stop these emails from Orchard?")).toBeVisible();
  await expect(page.getByText("Example Agency", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "custom-domain-unsubscribe", { fullPage: false });
  await page.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(heading(page, "You're unsubscribed")).toBeVisible();
  expect(new URL(page.url()).origin).toBe(custom);
  await expectNoPolicyViolations(page);

  // The one click in a mail program goes to the shared host, for every workspace.
  await page.goto(`${shared}/unsubscribe/${theirs}`);
  expect(await post(shared)).toBe(200);
});

/** People these checks sign in: a member of both workspaces, and one of neither. */
const PEOPLE = {
  member: { name: "Mina Member", email: "member@custom.e2e.test" },
  outsider: { name: "Otto Outsider", email: "outsider@custom.e2e.test" },
} as const;
const PASSWORD = "e2e-only-password-not-secret";

/** Makes the account when it isn't there, by an invitation, and puts it in the workspaces. */
async function person(
  context: BrowserContext,
  shared: string,
  who: keyof typeof PEOPLE,
  workspaces: string[],
): Promise<void> {
  const { name, email } = PEOPLE[who];
  const known = await asSystem((c) => c.query("select 1 from users where email = $1", [email]));
  if (known.rowCount === 0) {
    // The owner first, if this is the first spec to run: only an install's first account can sign up
    // without an invitation, and subdomains.spec.ts needs that to be them.
    const { rows } = await asSystem((db) => db.query("select 1 from users limit 1"));
    if (rows.length === 0) {
      const first = await context.newPage();
      await signUpOrIn(first);
      await first.close();
      await context.clearCookies();
    }
    const token = randomBytes(32).toString("base64url");
    const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await app.connect();
    await app.query("begin");
    await app.query("select set_config('app.workspace_id', $1, true)", [other]);
    await app.query(
      `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
       values ($1, $2, $3, 'member', $4, now() + interval '1 day')`,
      [other, randomUUID(), email, createHash("sha256").update(token).digest("hex")],
    );
    await app.query("commit");
    await app.end();
    const page = await context.newPage();
    await page.goto(`${shared}/sign-up?next=/invite/${token}`);
    await page.getByLabel("Your name").fill(name);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/sign-up"));
    await page.close();
    await context.clearCookies();
  }
  await asSystem(async (c) => {
    await c.query("update users set walkthrough_seen_at = now() where email = $1", [email]);
    for (const id of workspaces) {
      await c.query(
        `insert into memberships (workspace_id, user_id, role)
         select $1, id, 'admin' from users where email = $2`,
        [id, email],
      );
    }
  });
}

async function signInForm(page: Page, email: string): Promise<void> {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Every address the browser asked any server for, as a server's log would have it. */
function requests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (r) => {
    seen.push(r.url().split("#")[0] ?? "", r.headers().referer ?? "");
  });
  return seen;
}

test("signing in on a custom domain goes through the shared host and opens that workspace alone", async ({
  page,
  context,
  baseURL,
}, info) => {
  const { shared, custom } = origins(baseURL);
  await person(context, shared, "member", [E2E_CUSTOM.workspaceId, other]);
  const asked = requests(page);
  const tokens: string[] = [];
  page.on("response", (r) => {
    const to = r.headers().location ?? "";
    if (to.startsWith(`${custom}/auth/handoff#`)) tokens.push(to.split("#")[1] ?? "");
  });

  await page.goto(`${custom}/settings/members?x=1`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
  await signInForm(page, PEOPLE.member.email);
  await expect(page).toHaveURL(`${custom}/settings/members?x=1`);
  await expect(heading(page, "Members")).toBeVisible();
  await expectNoPolicyViolations(page);

  // The token went by in a fragment, and reached no server's log and no referrer.
  expect(tokens.length).toBeGreaterThan(0);
  for (const token of tokens) {
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    for (const address of asked) expect(address).not.toContain(token);
  }

  // One cookie on the domain, its own; none of the shared host's.
  const there = await context.cookies(custom);
  expect(there.map((c) => [c.name, c.domain, c.httpOnly])).toEqual([
    ["backcast-workspace", E2E_CUSTOM.host, true],
  ]);

  // This workspace, and no way to or word of the other one they're in.
  await page.goto(`${custom}/`);
  await expect(heading(page, "Brands")).toBeVisible();
  const menu = await appMenu(page);
  await expect(menu.getByText("(switch workspace)")).toHaveCount(0);
  await expect(menu.getByRole("link", { name: "Billing" })).toHaveCount(0);
  await expectAccessible(page);
  await screenshot(page, info, "custom-domain-app", { fullPage: false });
  expect((await page.goto(`${custom}/w/${OTHER_SLUG}`))?.status()).toBe(404);
  await page.goto(`${custom}/w/${SLUG}/settings/members`);
  await expect(page).toHaveURL(`${custom}/settings/members`);

  // Its cookie, carried to the shared host as whoever runs the domain could, is nobody's there.
  const thief = await page.context().browser()?.newContext();
  if (!thief) throw new Error("no browser");
  const session = there[0]?.value ?? "";
  await thief.addCookies(
    ["backcast-workspace", "backcast-shared.session_token", "better-auth.session_token"].map(
      (name) => ({ name, value: session, url: shared }),
    ),
  );
  const stolen = await thief.newPage();
  await stolen.goto(`${shared}/?all`);
  await expect(stolen).toHaveURL(new RegExp(`^${shared}/sign-in`));
  for (const path of ["get-session", "list-sessions", "list-accounts"]) {
    await stolen.goto(`${shared}/api/auth/${path}`);
    expect(await stolen.content()).not.toContain(PEOPLE.member.email);
  }
  await thief.close();
});

test("someone signed in already goes straight in, and signing out on either host ends both", async ({
  page,
  context,
  baseURL,
}) => {
  const { shared, custom } = origins(baseURL);
  await person(context, shared, "member", [E2E_CUSTOM.workspaceId, other]);
  await page.goto(`${shared}/sign-in`);
  await signInForm(page, PEOPLE.member.email);
  await expect(heading(page, "Workspaces")).toBeVisible();
  await page.goto(`${custom}/health`);
  await expect(page).toHaveURL(`${custom}/health`);

  // Out on the domain: out on the shared host too.
  await (await appMenu(page)).getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in`));
  await page.goto(`${shared}/?all`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in`));

  // In again, and out on the shared host: the domain's session goes with it.
  await signInForm(page, PEOPLE.member.email);
  await expect(heading(page, "Workspaces")).toBeVisible();
  await page.goto(`${custom}/health`);
  await expect(page).toHaveURL(`${custom}/health`);
  await page.goto(`${shared}/?all`);
  await (await appMenu(page)).getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in`));
  await page.goto(`${custom}/health`);
  await expect(page).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
});

test("someone who isn't in the workspace is told so on the shared host, not the domain", async ({
  page,
  context,
  baseURL,
}, info) => {
  const { shared, custom } = origins(baseURL);
  await person(context, shared, "outsider", [other]);
  await page.goto(`${custom}/`);
  await signInForm(page, PEOPLE.outsider.email);
  await expect(page).toHaveURL(`${shared}/auth/refused`);
  await expect(heading(page, "You can’t open that address")).toBeVisible();
  // It names no workspace.
  expect(await page.content()).not.toContain("Orchard");
  await expectAccessible(page);
  await screenshot(page, info, "custom-domain-refused");
  expect(await context.cookies(custom)).toHaveLength(1); // the state it left with, alone
});

test("a link from another browser signs nobody in", async ({
  page,
  browser,
  context,
  baseURL,
}, info) => {
  const { shared, custom } = origins(baseURL);
  await person(context, shared, "member", [E2E_CUSTOM.workspaceId]);
  // Stopped before the domain's page can use it.
  let link = "";
  await page.route(`${custom}/auth/handoff`, async (route) => {
    link = route.request().url();
    await route.abort();
  });
  const sent = page.waitForResponse((r) =>
    (r.headers().location ?? "").startsWith(`${custom}/auth/handoff#`),
  );
  await page.goto(`${custom}/`);
  await signInForm(page, PEOPLE.member.email);
  link = (await sent).headers().location ?? link;
  expect(link).toContain("#");

  const victims = await browser.newContext({ viewport: info.project.use.viewport ?? null });
  const victim = await victims.newPage();
  await victim.goto(link);
  await expect(heading(victim, "That sign-in didn’t finish")).toBeVisible();
  await expect(victim).toHaveURL(`${custom}/auth/handoff?failed=1`);
  await expectAccessible(victim);
  await screenshot(victim, info, "custom-domain-sign-in-failed");
  expect((await victims.cookies(custom)).map((c) => c.name)).not.toContain("backcast-workspace");
  // Sign in again starts over, with a state of its own.
  await victim.getByRole("link", { name: "Sign in again" }).click();
  await expect(victim).toHaveURL(new RegExp(`^${shared}/sign-in\\?next=`));
  await victims.close();
});

test("actions, and connecting a platform, work from a custom domain and come back to it", async ({
  page,
  context,
  baseURL,
}) => {
  const { shared, custom } = origins(baseURL);
  await person(context, shared, "member", [E2E_CUSTOM.workspaceId, other]);
  await page.goto(`${custom}/brands/new`);
  await signInForm(page, PEOPLE.member.email);
  await expect(page).toHaveURL(`${custom}/brands/new`);
  await page.getByLabel("Brand name").fill("Cedar Soap");
  await page.getByRole("button", { name: "Add brand" }).click();
  await expect(page).toHaveURL(new RegExp(`^${custom}/b/[0-9a-f-]{36}$`));
  const brand = page.url();

  // The assistant's API answers on the domain, for this workspace alone.
  const status = (slug: string) =>
    page.evaluate(
      async ([s, b]) =>
        (await fetch(`/api/assistant/conversations?slug=${s ?? ""}&brandId=${b ?? ""}`)).status,
      [slug, brand.split("/").pop()],
    );
  expect(await status(SLUG)).toBe(200);
  expect(await status(OTHER_SLUG)).toBe(404);

  // Google refuses; the person is back on the domain they left. The redirect chain runs on the
  // shared host, as the shared sign-in.
  await page.goto(
    `${custom}/api/connect/start/google?slug=${SLUG}&brandId=${brand.split("/").pop() ?? ""}`,
  );
  await expect(page).toHaveURL(new RegExp(`^${brand}/connections/new/google\\?`));
});

test("an action from the shared host's pages does nothing when it's posted to another host", async ({
  page,
  context,
  baseURL,
}) => {
  const { shared, custom } = origins(baseURL);
  const { email } = PEOPLE.member;
  await person(context, shared, "member", [E2E_CUSTOM.workspaceId]);
  const links = async () =>
    (
      await asSystem((c) =>
        c.query(
          "select 1 from password_resets r join users u on u.id = r.user_id where u.email = $1",
          [email],
        ),
      )
    ).rowCount;
  await asSystem((c) =>
    c.query("delete from password_resets where user_id = (select id from users where email = $1)", [
      email,
    ]),
  );
  // As its own page posts it.
  await page.goto(`${shared}/forgot-password`);
  const asked = page.waitForRequest((r) => r.method() === "POST" && "next-action" in r.headers());
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a link" }).click();
  const request = await asked;
  await expect(page.getByTestId("check-email")).toBeVisible();
  await expect.poll(links).toBe(1);
  const headers = {
    "next-action": request.headers()["next-action"] ?? "",
    "content-type": request.headers()["content-type"] ?? "",
    accept: "text/x-component",
  };
  const body = request.postData() ?? "";

  const post = (path: string) =>
    page.evaluate(
      async ([url, h, b]) => {
        const res = await fetch(url, { method: "POST", headers: h, body: b, redirect: "manual" });
        return res.text();
      },
      [path, headers, body] as const,
    );
  // From another page of the shared host, which hasn't got it, it still works: Next passes the post on to
  // the page that has, at this server's own address.
  expect(await post("/sign-in")).toContain("asked");
  await expect.poll(links).toBe(2);

  // As a script on the domain might, it doesn't: there that address looks like the shared host. The last
  // two are paths the proxy itself never sees.
  await page.goto(`${custom}${await brandLink(E2E_CUSTOM.workspaceId, "Acorn Tea")}`);
  for (const path of ["/", "/health", "/geo/nothing", "/_next/nothing"]) {
    expect(await post(path), path).not.toContain("asked");
  }
  await page.waitForTimeout(1_000);
  expect(await links()).toBe(2);
});
