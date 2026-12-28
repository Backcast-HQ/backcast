import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { ageSession, CREATED_PREFIX } from "./cleanup.ts";
import {
  closeFirstWalkthrough,
  E2E_USER,
  expectAccessible,
  screenshot,
  useTheme,
  type Theme,
  toast,
} from "./support.ts";

/**
 * Opens the Delete dialog, clicking again if the first click landed before the page hydrated
 * (on `next dev` such a click does nothing).
 */
async function openDeleteDialog(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Delete Northwind Outdoor?" });
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await page.getByRole("button", { name: "Delete workspace…" }).click();
    }
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

// Deleting a workspace (ADR 0039): an owner's Danger zone, typing the address to confirm, signing
// in again when the last sign-in is old, the locked workspace and canceling it. Runs with the
// create specs, since it makes a workspace; the setup step removes them. Each test signs in afresh,
// with a session of its own, so signing out here never ends the one the other specs share.

test.use({ storageState: { cookies: [], origins: [] } });

async function signIn(page: Page): Promise<void> {
  await page.getByLabel("Email").fill(E2E_USER.email);
  await page.getByLabel("Password").fill(E2E_USER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function freshOwner(page: Page, info: TestInfo, theme: Theme) {
  await useTheme(page, theme);
  await page.goto("/sign-in");
  await signIn(page);
  // Signed in once it leaves the sign-in page (on a phone, Sign out is in the closed menu).
  await expect(page).not.toHaveURL(/\/sign-in/);
  const slug = `${CREATED_PREFIX}delete-${info.project.name}-${theme}-${Date.now().toString(36)}`;
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("Northwind Outdoor");
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  if ((await page.locator('dialog[data-walkthrough="first"]').count()) > 0) {
    const tour = page.getByRole("dialog", { name: "How Backcast works" });
    await closeFirstWalkthrough(page, () => tour.getByRole("button", { name: "Skip" }).click());
  }
  return slug;
}

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`an owner deletes a workspace after typing its address, then cancels, in ${theme} mode`, async ({
    page,
  }, info) => {
    const slug = await freshOwner(page, info, theme);
    {
      await page.goto(`/w/${slug}/settings/workspace`);
      const tabs = page.getByRole("navigation", { name: "Settings" });
      await expect(tabs.getByRole("link", { name: "Workspace" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      const zone = page.getByRole("region", { name: "Danger zone" });
      await expect(zone).toBeVisible();
      await expectAccessible(page);
      await screenshot(page, info, `workspace-danger-zone-${theme}`);

      await openDeleteDialog(page);
      const dialog = page.getByRole("dialog", { name: "Delete Northwind Outdoor?" });
      await expect(dialog).toBeVisible();
      const confirm = dialog.getByLabel(`Type ${slug} to confirm`);
      const remove = dialog.getByRole("button", { name: "Delete workspace" });
      await expect(remove).toBeDisabled();
      await confirm.fill("northwind");
      await expect(remove).toBeDisabled();
      await confirm.fill(slug);
      await expect(remove).toBeEnabled();
      await expectAccessible(page);
      await screenshot(page, info, `workspace-delete-dialog-${theme}`, { fullPage: false });
      await remove.click();

      // Locked: every page of it says so, and only an owner can cancel.
      const locked = page.getByRole("heading", {
        level: 1,
        name: "Northwind Outdoor is scheduled for deletion",
      });
      await expect(locked).toBeVisible();
      await page.goto(`/w/${slug}`);
      await expect(locked).toBeVisible();
      await expect(page.getByText("An owner asked to delete this workspace.")).toBeVisible();
      await expectAccessible(page);
      await screenshot(page, info, `workspace-deletion-scheduled-${theme}`);

      await page.getByRole("button", { name: "Cancel deletion" }).click();
      await expect(toast(page)).toHaveText("Deletion canceled.");
      await expect(locked).toBeHidden();
      await expect(page.getByRole("region", { name: "Danger zone" })).toBeVisible();
      await page.goto(`/w/${slug}`);
      await expect(page.getByRole("heading", { level: 1, name: "Brands" })).toBeVisible();
    }
  });
}

test("an owner whose sign-in is old signs in again before deleting", async ({ page }, info) => {
  const slug = await freshOwner(page, info, "light");
  {
    const cookie = (await page.context().cookies()).find((c) => c.name.endsWith("session_token"));
    if (!cookie) throw new Error("signed in, but no session cookie");
    test.skip(!(await ageSession(cookie.value)), "needs DATABASE_SYSTEM_URL to age the session");
    await page.goto(`/w/${slug}/settings/workspace`);
    await openDeleteDialog(page);
    const dialog = page.getByRole("dialog", { name: "Delete Northwind Outdoor?" });
    await expect(dialog.getByText("For your security, sign in again")).toBeVisible();
    await expect(dialog.getByLabel(`Type ${slug} to confirm`)).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, "workspace-delete-sign-in-again", { fullPage: false });
    await dialog.getByRole("button", { name: "Sign in again" }).click();
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await signIn(page);
    await expect(page).toHaveURL(new RegExp(`/w/${slug}/settings/workspace$`));
    await openDeleteDialog(page);
    await expect(
      page
        .getByRole("dialog", { name: "Delete Northwind Outdoor?" })
        .getByLabel(`Type ${slug} to confirm`),
    ).toBeVisible();
  }
});

test("members and admins don't see the Workspace tab or its page", async ({ page }) => {
  await page.goto("/sign-in");
  await signIn(page);
  // Signed in once it leaves the sign-in page (on a phone, Sign out is in the closed menu).
  await expect(page).not.toHaveURL(/\/sign-in/);
  // The e2e user is a member or admin of the demo, never its owner.
  await page.goto("/w/demo/settings/members");
  await expect(
    page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Workspace" }),
  ).toHaveCount(0);
  const response = await page.goto("/w/demo/settings/workspace");
  expect(response?.status()).toBe(404);
});
