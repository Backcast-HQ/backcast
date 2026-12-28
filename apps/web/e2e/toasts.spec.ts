import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import {
  clickUntilShown,
  expectAccessible,
  expectFocusKept,
  openMenu,
  screenshot,
  toast,
  useTheme,
} from "./support.ts";

// The toast that says what became of something a person did (docs/ui.md, "Telling people what
// happened"): how long it stays, how it's closed, and that nothing on the page hides it or is
// hidden by it.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

/** Saves the demo brand's name as it is, which changes nothing and says "Brand name saved.". */
async function saveName(page: Page): Promise<void> {
  const name = page.getByLabel("Brand name", { exact: true });
  await page.locator("form").filter({ has: name }).getByRole("button", { name: "Save" }).click();
  await expect(toast(page)).toHaveText("Brand name saved.");
}

const close = (page: Page) => toast(page).getByRole("button", { name: "Close this message" });

/** Whether the toast is over what's at its middle, and doesn't touch `other`. */
async function clearOf(page: Page, other: string): Promise<void> {
  const problem = await page.evaluate((selector) => {
    const list = document.querySelector("[data-toast-list]")?.getBoundingClientRect();
    const box = document.querySelector(selector)?.getBoundingClientRect();
    if (!list || !box) return "one of them isn't on the page";
    const apart =
      list.right <= box.left ||
      box.right <= list.left ||
      list.bottom <= box.top ||
      box.bottom <= list.top;
    return apart ? "" : "the toast is on it";
  }, other);
  expect(problem).toBe("");
}

for (const theme of ["light", "dark"] as const) {
  test(`a success is a toast that can be read, closed and left alone, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${BRAND}/settings`, { waitUntil: "networkidle" });
    await saveName(page);
    // Read out once: in a polite live region, with its buttons left out of what's said.
    const region = page.locator("[data-toasts]");
    await expect(region).toHaveAttribute("aria-live", "polite");
    await expect(close(page).locator("xpath=..")).toHaveAttribute("aria-live", "off");
    await clearOf(page, "[data-assistant-launcher]");
    await expectAccessible(page);
    await screenshot(page, info, `toast-success-${theme}`, { fullPage: false });

    // Closed with the pointer, focus goes back to what was pressed.
    await close(page).click();
    await expect(toast(page)).toHaveCount(0);
    await expectFocusKept(page);
  });
}

test("a success goes by itself, but not while the pointer or focus is on it", async ({ page }) => {
  await page.goto(`${BRAND}/settings`, { waitUntil: "networkidle" });
  const save = page
    .locator("form")
    .filter({ has: page.getByLabel("Brand name", { exact: true }) })
    .getByRole("button", { name: "Save" });
  await saveName(page);
  await toast(page).hover();
  await page.waitForTimeout(7_000);
  await expect(toast(page)).toBeVisible();
  // From the pointer to the keyboard: held still.
  await save.focus();
  await close(page).focus();
  await page.mouse.move(1, 1);
  await page.waitForTimeout(7_000);
  await expect(toast(page)).toBeVisible();
  // Closed from the keyboard, focus goes back to where it came from.
  await page.keyboard.press("Enter");
  await expect(toast(page)).toHaveCount(0);
  await expect(save).toBeFocused();
  // With neither on it, it goes.
  await saveName(page);
  await expect(toast(page)).toHaveCount(0, { timeout: 10_000 });
});

test("two at once stay apart, and never sit on the focused control", async ({ page }, info) => {
  await page.goto(`${BRAND}/settings`, { waitUntil: "networkidle" });
  await saveName(page);
  await page
    .locator("form")
    .filter({ has: page.getByRole("radio").first() })
    .getByRole("button", { name: /^Save/ })
    .first()
    .press("Enter");
  await expect(page.getByTestId("toast")).toHaveCount(2);
  await expectAccessible(page);
  await screenshot(page, info, "toast-several", { fullPage: false });
  // Every control the page has, focused in turn, is clear of them.
  const covered = await page.evaluate(async () => {
    const found: string[] = [];
    const controls = document.querySelectorAll<HTMLElement>(
      "main a[href], main button, main input",
    );
    for (const el of controls) {
      if (el.getClientRects().length === 0 || el.matches(":disabled")) continue;
      el.focus();
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const a = el.getBoundingClientRect();
      const b = document.querySelector("[data-toast-list]")?.getBoundingClientRect();
      if (b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
        found.push(el.textContent || el.id);
      }
    }
    return found;
  });
  expect(covered).toEqual([]);
});

test("a dialog doesn't hide a toast, or keep it from being closed", async ({ page }, info) => {
  await page.goto(`${BRAND}/settings`, { waitUntil: "networkidle" });
  await saveName(page);
  const dialog =
    info.project.name === "phone"
      ? await openMenu(page)
      : page.getByRole("dialog", { name: "How Backcast works" });
  if (info.project.name !== "phone") {
    await clickUntilShown(page.getByRole("button", { name: "How Backcast works" }), dialog);
  }
  await expect(toast(page)).toHaveText("Brand name saved.");
  await toast(page).hover();
  await screenshot(page, info, "toast-over-dialog", { fullPage: false });
  await close(page).click();
  await expect(toast(page)).toHaveCount(0);
  await expect(dialog).toBeVisible();
});

test("a toast stays clear of the open assistant, and through a move to another page", async ({
  page,
}, info) => {
  await page.goto(`${BRAND}/settings`, { waitUntil: "networkidle" });
  await saveName(page);
  await page.getByRole("main").getByRole("link", { name: "Conversions", exact: true }).click();
  await expect(page).toHaveURL(/\/conversions$/);
  await expect(toast(page)).toHaveText("Brand name saved.");
  if (info.project.name === "phone") return;
  await toast(page).hover();
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  await expect(page.locator("[data-assistant-panel][open]")).toBeVisible();
  await clearOf(page, "[data-assistant-panel]");
  await page.setViewportSize({ width: 800, height: 900 });
  await clearOf(page, "[data-assistant-panel]");
});
