import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectFocusKept, useTheme } from "./support.ts";

// Keyboard focus is never left on <body> (WCAG 2.4.3): a button waiting on its answer keeps it, and
// a refused form gives it to what was refused. And nothing can be sent twice while its answer is on
// its way.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const text = (project: string) => `E2E focus note (${project})`;

async function removeNotes(project: string): Promise<void> {
  await inDemo(async (db) => {
    await db.query("delete from brand_notes where brand_id = $1 and body like $2", [
      DEMO_BRAND_ID,
      `${text(project)}%`,
    ]);
  });
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeNotes(info.project.name);
});

test.afterAll(async ({ request: _ }, info) => {
  await removeNotes(info.project.name);
});

/** Holds every server action until `release`, counting them. */
async function holdActions(page: Page): Promise<{ sent: () => number; release: () => void }> {
  let sent = 0;
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !request.headers()["next-action"]) return route.fallback();
    sent += 1;
    await held;
    await route.fallback();
  });
  return { sent: () => sent, release };
}

for (const form of [
  { path: "/w/demo/brands/new", button: "Add brand", field: "Brand name" },
  { path: "/workspaces/new", button: "Create workspace", field: "Workspace name" },
  { path: `${BRAND}/settings`, button: "Save", field: "Brand name" },
]) {
  test(`a refused "${form.button}" is sent once and focuses its field`, async ({ page }) => {
    await useTheme(page, "light");
    await page.goto(form.path, { waitUntil: "networkidle" });
    const field = page.getByLabel(form.field, { exact: true });
    // Spaces pass the browser's own check, and the server refuses them.
    await field.fill("   ");
    const button = page
      .locator("form")
      .filter({ has: field })
      .getByRole("button", { name: form.button, exact: true });
    const hold = await holdActions(page);
    await button.press("Enter");
    const waiting = page.locator('form button[type="submit"][aria-disabled="true"]');
    await expect(waiting).toBeFocused();
    // Pressed again, clicked, and sent from the field with Enter: all refused.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await waiting.click({ force: true });
    await field.press("Enter");
    await waiting.focus();
    hold.release();
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expectFocusKept(page);
    expect(hold.sent()).toBe(1);
  });
}

test("a note is saved once, however often it's sent", async ({ page }, info) => {
  await page.goto(`${BRAND}/notes`);
  const note = page.getByLabel("Note", { exact: true });
  await clickUntilShown(page.getByRole("button", { name: "Add a note" }), note);
  await note.fill(text(info.project.name));
  const hold = await holdActions(page);
  await page.getByRole("button", { name: "Add note" }).press("Enter");
  const waiting = page.getByRole("button", { name: "Saving…" });
  await expect(waiting).toBeFocused();
  await page.keyboard.press("Enter");
  await waiting.click({ force: true });
  await page.getByLabel("Day", { exact: true }).press("Enter");
  hold.release();
  const item = page.getByRole("listitem").filter({ hasText: text(info.project.name) });
  await expect(item).toHaveCount(1);
  expect(hold.sent()).toBe(1);
});

test("a form that finds its own problems focuses the first", async ({ page }) => {
  await page.goto(`${BRAND}/fields`);
  const dialog = page.getByRole("dialog", { name: "New field" });
  await clickUntilShown(page.getByRole("button", { name: "New field" }), dialog);
  await dialog.getByRole("button", { name: "Save field" }).press("Enter");
  await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
});
