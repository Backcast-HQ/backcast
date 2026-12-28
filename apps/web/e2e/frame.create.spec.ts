import { expect, test, type Page } from "@playwright/test";
import {
  appMenu,
  clickUntilShown,
  expectAccessible,
  expectNoPolicyViolations,
  screenshot,
  useTheme,
} from "./support.ts";
import { systemQuery } from "./cleanup.ts";
import { seedBrandLink } from "./fixtures.ts";

// A host's own frame on share links and on what a client sees (ADR 0063). The app runs a stand-in
// host (lib/e2e-plugins.ts) that has one in workspaces whose address starts "e2e-frame-", and
// nowhere else. Runs with the create specs, since it makes a workspace; setup removes it.

/** The logo came from the page's own address, and drew. */
async function expectOwnLogo(page: Page, within: string, src: RegExp): Promise<void> {
  const logo = page.locator(within).getByRole("img", { name: "Example Agency" }).first();
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute("src", src);
  expect(await logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(96);
}

test("a host's frame replaces Backcast's on a share link and for a client, and not for the team", async ({
  page,
  browser,
}, info) => {
  test.slow();
  const slug = `e2e-frame-${info.project.name}-${Date.now().toString(36)}`;
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("Orchard Agency");
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  await page.goto(`/w/${slug}/brands/new`);
  await page.getByLabel("Brand name").fill("Acorn Tea");
  await page.getByRole("button", { name: "Add brand" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/[0-9a-f-]{36}$`));
  const brandId = page.url().split("/").pop() ?? "";

  // The team sees Backcast's.
  await expect(page.getByRole("link", { name: "Backcast home" }).first()).toBeAttached();
  await expect(page).toHaveTitle(/· Backcast$/);

  // A link to the brand's Overview, written straight in, as links made before reports were shared.
  const { rows } = await systemQuery<{ id: string }>("select id from workspaces where slug = $1", [
    slug,
  ]);
  const path = await seedBrandLink(
    "brand_overview",
    { range: "last-28", compare: "previous_period", metric: null },
    "E2E frame",
    { workspaceId: rows[0]?.id ?? "", brandId },
  );
  const viewport = info.project.use.viewport ?? null;
  const readers = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport,
  });
  const reader = await readers.newPage();
  await reader.goto(path);
  await expect(reader.getByRole("heading", { level: 1, name: "Acorn Tea" })).toBeVisible();
  await expectOwnLogo(reader, "header", /^\/r\/[^/]+\/frame-logo$/);
  await expect(reader.getByText("Powered by")).toHaveCount(0);
  // Markup in the footer is text.
  await expect(reader.getByRole("contentinfo")).toHaveText(
    "Prepared by Example Agency. Questions? Ask <b>your team</b>.",
  );
  await expectNoPolicyViolations(reader);
  for (const theme of ["light", "dark"] as const) {
    await useTheme(reader, theme);
    await reader.reload();
    await expectAccessible(reader);
    await screenshot(reader, info, `frame-share-link-${theme}`, { fullPage: false });
  }
  // On paper too (ADR 0059), where there's no bar: the logo is on the page, and drawn before the page
  // says it's ready to print.
  await reader.goto(`${path}?print=1`);
  await expect(reader.locator('body[data-ready="true"]')).toBeAttached();
  await expect(reader.getByRole("banner")).toHaveCount(0);
  await expectOwnLogo(reader, "main", /^\/r\/[^/]+\/frame-logo$/);
  await expect(reader.getByText("Powered by")).toHaveCount(0);
  await expect(reader.getByRole("contentinfo")).toHaveText(
    "Prepared by Example Agency. Questions? Ask <b>your team</b>.",
  );
  await expectNoPolicyViolations(reader);
  await screenshot(reader, info, "frame-print", { fullPage: false });
  await readers.close();

  // A client, invited to the brand.
  await page.goto(`/w/${slug}/settings/members`);
  const dialog = page.getByRole("dialog", { name: "Invite someone" });
  await clickUntilShown(page.getByRole("button", { name: "Invite someone" }), dialog);
  await dialog.getByLabel("Email", { exact: true }).fill(`${slug}@example.com`);
  await dialog.getByLabel("Role", { exact: true }).selectOption({ label: "Client" });
  await dialog.getByRole("checkbox", { name: "Acorn Tea" }).check();
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  const link = await page.getByTestId("invite-link").textContent();
  const theirs = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport,
  });
  const them = await theirs.newPage();
  await them.goto(new URL(link ?? "").pathname);
  await them.getByRole("link", { name: "Create your account with a password" }).click();
  await them.getByLabel("Your name").fill("Cleo Client");
  await them.getByLabel("Password").fill("correct horse battery staple");
  await them.getByRole("button", { name: "Create account" }).click();
  await them.getByRole("button", { name: "Join Orchard Agency" }).click();
  await expect(them).toHaveURL(new RegExp(`/w/${slug}$`));
  await expect(them).toHaveTitle("Brands · Example Agency");
  await expect(them.getByRole("link", { name: "Backcast home" })).toHaveCount(0);
  await expect(them.getByRole("link", { name: "Example Agency home" }).first()).toBeAttached();
  for (const theme of ["light", "dark"] as const) {
    await useTheme(them, theme);
    await them.goto(`/w/${slug}/b/${brandId}`);
    await expect(them.getByRole("heading", { level: 1, name: "Acorn Tea" })).toBeVisible();
    await expect(them).toHaveTitle("Overview · Acorn Tea · Example Agency");
    await expectAccessible(them);
    await screenshot(them, info, `frame-client-${theme}`, { fullPage: false });
  }
  const menu = await appMenu(them);
  await expect(menu.getByText("Prepared by Example Agency")).toBeVisible();
  await expect(menu.getByText("Powered by")).toHaveCount(0);
  await expect(menu.getByRole("link", { name: /^Backcast (v\d|dev)/ })).toHaveCount(0);
  await expectNoPolicyViolations(them);
  await theirs.close();
});
