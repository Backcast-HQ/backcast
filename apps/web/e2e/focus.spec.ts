import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectFocusKept, useTheme } from "./support.ts";

// Keyboard focus is never left on <body> (WCAG 2.4.3): a button waiting on its answer keeps it, a
// refused form gives it to what was refused, and a control replaced in place passes it on and gets
// it back. And nothing can be sent twice while its answer is on its way.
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

test("a note's form, its confirm and the note itself pass focus on and give it back", async ({
  page,
}, info) => {
  await page.goto(`${BRAND}/notes`);
  const add = page.getByRole("button", { name: "Add a note" });
  const note = page.getByLabel("Note", { exact: true });
  await clickUntilShown(add, note);
  // Opened in place: its first field, and Cancel gives focus back.
  await expect(page.getByLabel("Day", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(add).toBeFocused();

  await add.press("Enter");
  await note.fill(text(info.project.name));
  const hold = await holdActions(page);
  await page.getByRole("button", { name: "Add note" }).press("Enter");
  const waiting = page.getByRole("button", { name: "Saving…" });
  await expect(waiting).toBeFocused();
  await page.keyboard.press("Enter");
  await waiting.click({ force: true });
  await page.getByLabel("Day", { exact: true }).press("Enter");
  hold.release();
  await expect(add).toBeFocused();
  expect(hold.sent()).toBe(1);

  // Sent once, so there's one of it.
  const item = page.getByRole("listitem").filter({ hasText: text(info.project.name) });
  await expect(item).toHaveCount(1);

  await item.getByRole("button", { name: "Edit" }).press("Enter");
  await expect(page.getByLabel("Day", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(item.getByRole("button", { name: "Edit" })).toBeFocused();

  // The question takes focus, not its answer: a second Enter must not delete the note.
  const remove = item.getByRole("button", { name: "Delete", exact: true });
  await remove.press("Enter");
  const question = item.getByRole("group", { name: "Delete this note?" });
  await expect(question).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(question).toBeFocused();
  await item.getByRole("button", { name: "Keep it" }).press("Enter");
  await expect(remove).toBeFocused();

  await remove.press("Enter");
  await item.getByRole("button", { name: "Delete it" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Note deleted." })).toBeVisible();
  await expect(item).toHaveCount(0);
  await expectFocusKept(page);
});

test("the note form under a chart takes focus and gives it back", async ({ page }) => {
  await page.goto(`${BRAND}/social`);
  const add = page.getByRole("button", { name: "Add a note", exact: true });
  await clickUntilShown(add, page.getByLabel("Note", { exact: true }));
  await expect(page.getByLabel("Day", { exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(add).toBeFocused();

  // A day's list closes back to its marker.
  const marker = page
    .getByRole("group", { name: /^Flags under/ })
    .getByRole("button")
    .first();
  await marker.press("Enter");
  await page.getByRole("button", { name: "Close the list" }).press("Enter");
  await expect(marker).toBeFocused();
});

test("a rule that's removed, and a field that isn't ready, keep focus in the editor", async ({
  page,
}) => {
  await page.goto(`${BRAND}/fields`);
  const dialog = page.getByRole("dialog", { name: "New field" });
  await clickUntilShown(page.getByRole("button", { name: "New field" }), dialog);
  await dialog.getByRole("button", { name: "Add a rule" }).click();
  // The rule goes and takes its button with it: focus goes to the rule beside it.
  await dialog.getByRole("button", { name: "Remove rule 2", exact: true }).press("Enter");
  await expectFocusKept(page, dialog.getByRole("listitem").first());
  // Saved with nothing filled in: the first field that needs it.
  await dialog.getByRole("button", { name: "Save field" }).press("Enter");
  await expect(dialog.getByLabel("Name", { exact: true })).toBeFocused();
});

test("what's focused stays in view when its row moves down the list", async ({ page }) => {
  await page.goto(`${BRAND}/connections`, { waitUntil: "networkidle" });
  const rows = page.getByRole("list", { name: "Connections" }).locator("> li");
  expect(await rows.count()).toBeGreaterThan(4);
  // Moved before React has taken the page over, the list would be built again without the row focused.
  await expect
    .poll(() =>
      rows.evaluateAll((all) =>
        all.every((row) => Object.keys(row).some((key) => key.startsWith("__reactFiber"))),
      ),
    )
    .toBe(true);
  // As React moves a row that sorts elsewhere: the same element, put in its new place, with focus
  // given back to it but the page left where it was.
  await rows.first().evaluate((row) => {
    const control = row.querySelector<HTMLElement>("summary, button, a[href]");
    if (!control) throw new Error("nothing to focus in the first connection");
    control.focus();
    row.parentElement?.append(row);
    control.focus({ preventScroll: true });
  });
  await expectFocusKept(page);
});
