import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { expectAccessible, expectNoPolicyViolations, screenshot } from "../e2e/support.ts";
import { E2E_CUSTOM } from "../playwright.subdomains.config.ts";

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

async function asSystem<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const url = process.env.DATABASE_SYSTEM_URL;
  if (!url) throw new Error("DATABASE_SYSTEM_URL must be set for the custom domain checks");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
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
