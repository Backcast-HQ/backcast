import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { CREATED_PREFIX, makeMemberWorkspace } from "./cleanup.ts";
import { expectAccessible, openMenu, screenshot, useTheme } from "./support.ts";

// Runs after the other specs (its own projects), since it gives the e2e user more workspaces than
// the demo; the setup step removes them again on the next run.

/** A slug no other test in this run uses. */
function freshSlug(info: TestInfo, what: string): string {
  return `${CREATED_PREFIX}${what}-${info.project.name}-${Date.now().toString(36)}`;
}

async function createWorkspace(page: Page, name: string, slug: string): Promise<void> {
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill(name);
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
}

test("someone creates a workspace, then adds its first client", async ({ page }, info) => {
  const slug = freshSlug(info, "flow");
  await page.goto("/?all");
  await page.getByRole("link", { name: "Create a workspace" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Create a workspace" })).toBeVisible();
  await page.getByLabel("Workspace name").fill("Northwind Agency");
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();

  // The new, empty workspace: its creator owns it, so they may add a client.
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  await expect(page.getByText("No clients yet")).toBeVisible();
  await page.getByRole("link", { name: "Add a client" }).click();
  await page.getByLabel("Client name").fill("Harbour Tea");
  await page.getByLabel("Reporting time zone").selectOption("Europe/London");
  await page.getByLabel("Reporting currency").selectOption("GBP");
  await page.getByRole("button", { name: "Add client" }).click();

  // Its Overview, in the zone and currency chosen, with no data yet.
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/c/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Harbour Tea");
  await expect(page.getByText("GBP · Europe/London")).toBeVisible();
  await page.goto(`/w/${slug}`);
  await expect(page.getByRole("list", { name: "Clients" })).toContainText("Harbour Tea");
});

test("a slug already in use is refused, and what was typed stays", async ({ page }) => {
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("Another demo");
  await page.getByLabel("Address").fill("demo");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.locator("#form-error")).toContainText("That address is taken");
  await expect(page.getByLabel("Address")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Workspace name")).toHaveValue("Another demo");
  await expect(page.getByLabel("Workspace name")).not.toHaveAttribute("aria-invalid", "true");
});

test("a member can't add clients", async ({ page }, info) => {
  const slug = await makeMemberWorkspace(`member-${info.project.name}-${Date.now().toString(36)}`);
  test.skip(!slug, "needs DATABASE_SYSTEM_URL to make a workspace the user is only a member of");
  await page.goto(`/w/${slug}`);
  await expect(page.getByText("No clients yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add a client" })).toHaveCount(0);
  await page.goto(`/w/${slug}/clients/new`);
  await expect(
    page.getByText("Only the workspace's owners and admins can add clients."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add client" })).toHaveCount(0);
});

test("the workspace switcher leads on to creating another", async ({ page }, info) => {
  // The switcher is in the sidebar from 1024 px, and in the menu on a phone.
  await page.goto("/w/demo");
  const nav = info.project.name === "create-phone" ? await openMenu(page) : page;
  await nav.getByRole("link", { name: /^Demo Workspace/ }).click();
  await expect(page.getByRole("link", { name: "Create a workspace" })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the create forms are accessible in ${theme} mode, errors included`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto("/workspaces/new");
    await expect(page.getByRole("heading", { level: 1, name: "Create a workspace" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `workspace-new-${theme}`);
    await page.getByLabel("Workspace name").fill("Bad address");
    await page.getByLabel("Address").fill("-nope-");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.locator("#form-error")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `workspace-new-error-${theme}`);

    const slug = freshSlug(info, theme);
    await createWorkspace(page, "Northwind Agency", slug);
    await expect(page.getByText("No clients yet")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `clients-empty-${theme}`);
    await page.goto(`/w/${slug}/clients/new`);
    await expect(page.getByRole("heading", { level: 1, name: "Add a client" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `client-new-${theme}`);
  });
}
