import { expect, test, type Page } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  deleteFixtureApps,
  fixtureAppPrefix,
  inDemo,
  makeDemoAdmin,
} from "./fixtures.ts";
import { CREATED_PREFIX, fixtureGoals, resetEngagementFixtures } from "./goal-fixtures.ts";
import {
  addPlatformApp,
  APPS_PAGE,
  clickUntilShown,
  expectAccessible,
  expectFocusKept,
  holdActions,
  openAppsRow,
  screenshot,
  toast,
  useTheme,
} from "./support.ts";

// What became of a server action is told once, from the action's own answer (lib/use-action.ts):
// in the form while it's there, and in a toast when it was done, or once the form has gone.
const SPEC = "results";
const label = (project: string, what: string) => `${fixtureAppPrefix(SPEC, project)} ${what}`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApps(SPEC, info.project.name);
  await resetEngagementFixtures(info.project.name);
});

test.afterAll(async ({ request: _ }, info) => {
  await deleteFixtureApps(SPEC, info.project.name);
  await resetEngagementFixtures(info.project.name);
});

/** Opens "Add a Meta app" and fills it in, without sending it. */
async function fillApp(page: Page, name: string, clientId: string) {
  await page.goto(APPS_PAGE);
  const panel = await openAppsRow(page, "Meta");
  await panel.getByRole("button", { name: "Add a Meta app" }).click();
  const form = page.getByRole("dialog").getByRole("form", { name: "Add a Meta app" });
  await form.getByLabel("Name").fill(name);
  await form.getByLabel("App ID").fill(clientId);
  await form.getByLabel("App secret").fill("e2e-only");
  return form;
}

test("an answer that lands after its form has gone is still told", async ({ page }, info) => {
  const p = info.project.name;
  // The dialog, and the form in it, close while the app is being added: a slow server, or a page
  // that was refreshed underneath. This is how "Added" was lost, now and then, in CI.
  const form = await fillApp(page, label(p, "late"), `e2e-late-${p}`);
  const hold = await holdActions(page);
  await form.getByRole("button", { name: "Add Meta app" }).click();
  await expect(form.getByRole("button", { name: "Adding…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(toast(page)).toHaveCount(0);
  hold.release();
  await expect(toast(page)).toHaveText(`Added “${label(p, "late")}”.`);
  await expect(page.getByTestId("toast")).toHaveCount(1);
});

test("an answer that lands on the way to another page is still told", async ({ page }, info) => {
  const p = info.project.name;
  const form = await fillApp(page, label(p, "moved"), `e2e-moved-${p}`);
  const hold = await holdActions(page);
  await form.getByRole("button", { name: "Add Meta app" }).click();
  await expect(form.getByRole("button", { name: "Adding…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "Members", exact: true })
    .click();
  // React shows the next page once the answer is in: both, and the page that asked is gone.
  hold.release();
  await expect(toast(page)).toHaveText(`Added “${label(p, "moved")}”.`);
  // With the pointer on it, it stays however long the next page takes.
  await toast(page).hover();
  await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
  await expect(toast(page)).toBeVisible();
});

test("a toast that comes up under a still pointer goes by itself", async ({ page }, info) => {
  const p = info.project.name;
  const form = await fillApp(page, label(p, "still"), `e2e-still-${p}`);
  const hold = await holdActions(page);
  await form.getByRole("button", { name: "Add Meta app" }).click();
  await expect(form.getByRole("button", { name: "Adding…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Left where the toast is about to be, as it is after a button at the foot of the screen.
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.mouse.move(width / 2, height - 36);
  hold.release();
  await expect(toast(page)).toHaveText(`Added “${label(p, "still")}”.`);
  expect(await toast(page).evaluate((el) => el.matches(":hover"))).toBe(true);
  await expect(page.getByTestId("toast")).toHaveCount(0, { timeout: 12_000 });
});

for (const theme of ["light", "dark"] as const) {
  test(`an error stays in the form that asked, with what was typed, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const p = info.project.name;
    const name = label(p, `kept ${theme}`);
    const form = await fillApp(page, name, `e2e-kept-${p}-${theme}`);
    // The connection drops: no answer at all.
    await page.route("**/*", (route) =>
      route.request().headers()["next-action"] ? route.abort() : route.fallback(),
    );
    const add = form.getByRole("button", { name: "Add Meta app" });
    await add.click();
    const alert = form.getByRole("alert");
    await expect(alert).toHaveText(/^Something went wrong before Backcast could answer/);
    await expect(alert).toBeFocused();
    await expect(form.getByLabel("Name")).toHaveValue(name);
    await expect(form.getByLabel("App secret")).toHaveValue("e2e-only");
    // Said there, and only there.
    await page.waitForTimeout(1_000);
    await expect(toast(page)).toHaveCount(0);
    await expectAccessible(page);
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    await screenshot(page, info, `result-error-in-form-${theme}`, { fullPage: false });

    // The connection is back, and what was typed is sent as it was.
    await page.unroute("**/*");
    await add.click();
    await expect(toast(page)).toHaveText(`Added “${name}”.`);
    // A mistake that's about a field marks it and focuses it.
    const again = await fillApp(page, label(p, "again"), `e2e-kept-${p}-${theme}`);
    await again.getByRole("button", { name: "Add Meta app" }).click();
    await expect(again.getByRole("alert")).toHaveText("This workspace already has that Meta app.");
    await expect(again.getByLabel("App ID")).toBeFocused();
    await expect(again.getByLabel("App ID")).toHaveAttribute("aria-invalid", "true");
    await expect(toast(page)).toHaveCount(0);
  });

  test(`an error with no form left is a toast that stays and tries again, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const p = info.project.name;
    const name = label(p, `retried ${theme}`);
    await addPlatformApp(page, "Meta app", {
      label: name,
      clientId: `e2e-retried-${p}-${theme}`,
      secret: "e2e-only",
    });
    await toast(page).getByRole("button", { name: "Close this message" }).click();
    await page.getByRole("button", { name: `Remove ${name}` }).click();
    const dialog = page.getByRole("dialog");
    let failed = 0;
    await page.route("**/*", async (route) => {
      if (!route.request().headers()["next-action"]) return route.fallback();
      failed += 1;
      // Slow to fail, so the dialog has closed by the time it does.
      await expect(dialog).toHaveCount(0);
      return route.abort();
    });
    await dialog.getByRole("button", { name: "Remove app" }).click();
    await expect(dialog.getByRole("button", { name: "Removing…" })).toBeVisible();
    await page.keyboard.press("Escape");
    const words = "Something went wrong before Backcast could answer. Try again.";
    await expect(toast(page)).toContainText(words);
    await expectAccessible(page);
    // The dev server's own badge for the failed request isn't the app's.
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    await screenshot(page, info, `toast-error-${theme}`, { fullPage: false });
    // It doesn't go by itself.
    await page.waitForTimeout(7_000);
    await expect(toast(page)).toContainText(words);

    await toast(page).getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => failed).toBe(2);
    await expect(toast(page)).toContainText(words);
    await expect(page.getByTestId("toast")).toHaveCount(1);
    await page.unroute("**/*");
    await toast(page).getByRole("button", { name: "Try again" }).press("Enter");
    await expect(toast(page)).toHaveText(`Removed “${name}”.`);
    await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
    await expectFocusKept(page);
  });
}

test("a refusal with no form to show it is a toast, with nothing to try again", async ({
  page,
}, info) => {
  const words = `E2E results note (${info.project.name})`;
  const remove = () =>
    inDemo(async (db) => {
      await db.query("delete from brand_notes where brand_id = $1 and body = $2", [
        DEMO_BRAND_ID,
        words,
      ]);
    });
  await remove();
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/notes`);
  await clickUntilShown(
    page.getByRole("button", { name: "Add a note" }),
    page.getByLabel("Note", { exact: true }),
  );
  await page.getByLabel("Note", { exact: true }).fill(words);
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(toast(page)).toHaveText("Note added.");
  const note = page.getByRole("listitem").filter({ hasText: words });
  await note.getByRole("button", { name: "Delete", exact: true }).click();
  // Gone since the page was drawn.
  await remove();
  await note.getByRole("button", { name: "Delete it" }).click();
  await expect(toast(page)).toHaveText("That note is gone: someone deleted it. Reload the page.");
  await expect(toast(page)).toHaveAttribute("data-toast", "error");
  await expect(toast(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expectAccessible(page);
});

test("a form in a disclosure closes it once it's done, and keeps it open when refused", async ({
  page,
}, info) => {
  const { engagement } = fixtureGoals(info.project.name);
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/engagements/${engagement.id}`);
  const summary = page.getByText("Edit engagement");
  const name = page.getByLabel("Name", { exact: true });
  await clickUntilShown(summary, name);
  await name.fill("   ");
  await page.getByRole("button", { name: "Save" }).press("Enter");
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.fill(engagement.name);
  await page.getByRole("button", { name: "Save" }).press("Enter");
  await expect(toast(page)).toHaveText(`Engagement “${engagement.name}” saved.`);
  await expect(name).toBeHidden();
  await expectFocusKept(page);
});

test.describe("before the page's scripts load", () => {
  test("a refused form comes back open, with its error and what was typed", async ({
    page,
  }, info) => {
    const { engagement } = fixtureGoals(info.project.name);
    const typed = `${CREATED_PREFIX} (${info.project.name}) early`;
    // Every script waits, so the form is sent as a browser sends any form.
    let load = () => {};
    const loaded = new Promise<void>((done) => {
      load = done;
    });
    await page.route(/\/_next\/static\/.*\.js/, async (route) => {
      await loaded;
      await route.fallback();
    });
    await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/engagements/${engagement.id}`, {
      waitUntil: "commit",
    });
    const name = page.getByLabel("Name", { exact: true });
    await page.getByText("Edit engagement").click();
    await name.fill(typed);
    await page.getByLabel("Starts").fill("2026-03-01");
    await page.getByLabel("Ends").fill("2026-02-01");
    const posted = page.waitForRequest((r) => r.method() === "POST");
    await page.getByRole("button", { name: "Save" }).click({ noWaitAfter: true });
    await posted;
    load();
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toHaveText("The end date is before the start date.");
    await expect(alert).toBeVisible();
    await expect(name).toHaveValue(typed);
  });
});
