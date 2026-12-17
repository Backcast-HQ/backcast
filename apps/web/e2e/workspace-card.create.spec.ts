import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { CREATED_PREFIX } from "./cleanup.ts";
import { appMenu, expectAccessible, screenshot, useTheme, type Theme } from "./support.ts";

// The workspace card at the top of the menu, with names long enough to wrap. Runs with the create
// specs (its name ends in create.spec.ts), since it makes workspaces; the setup step removes them.

const LONG = "Northwind Outdoor Supply Company";
const LONGER = "Northwind Outdoor Supply Company of the Pacific Northwest, Alaska and Yukon";
// One word with nowhere to break.
const UNBROKEN = "Northwindoutdoorsupplycompanyofthepacificnorthwestalaskaandyukon";

async function createWorkspace(page: Page, info: TestInfo, name: string): Promise<string> {
  const slug = `${CREATED_PREFIX}card-${info.project.name}-${Date.now().toString(36)}`;
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill(name);
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  return slug;
}

const card = (menu: Locator) =>
  menu.getByRole("link", { name: /\((switch workspace|workspace list)\)$/ });
const name = (link: Locator) => link.locator("[title]");

/**
 * How many lines the name takes, whether it's cut short, and whether anything in the card spills
 * out of it. Waits for the web fonts first, so the lines are counted in Schibsted.
 */
async function measure(link: Locator) {
  await link.page().evaluate(() => document.fonts.ready);
  return link.evaluate((el) => {
    const name = el.querySelector<HTMLElement>("[title]");
    if (!name) throw new Error("no name");
    const lineHeight = parseFloat(getComputedStyle(name).lineHeight);
    const box = el.getBoundingClientRect();
    const spills = [...el.querySelectorAll<HTMLElement>("*")].some((child) => {
      const r = child.getBoundingClientRect();
      return r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5);
    });
    return {
      lines: Math.round(name.getBoundingClientRect().height / lineHeight),
      clipped: name.scrollHeight > name.clientHeight + 1,
      spills: spills || el.scrollWidth > el.clientWidth,
    };
  });
}

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`a long workspace name wraps in the card, never overflowing it, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await createWorkspace(page, info, LONG);
    const menu = await appMenu(page);
    const link = card(menu);
    // The name is the card's headline, and the card still leads to every workspace (the e2e user
    // has the demo too, so it says it switches).
    await expect(link).toHaveAccessibleName(`${LONG} (switch workspace)`);
    await expect(link).toHaveAttribute("href", /\/\?all$/);
    await expect(name(link)).toHaveAttribute("title", LONG);
    const { lines, clipped, spills } = await measure(link);
    // Two lines in the 232 px sidebar (its width from 1024 px up); the phone menu, up to 320 px
    // wide, takes it in one or two.
    if (info.project.name === "create-desktop") expect(lines).toBe(2);
    else expect(lines).toBeLessThanOrEqual(2);
    expect(clipped).toBe(false);
    expect(spills).toBe(false);
    await expectAccessible(page);
    await screenshot(page, info, `workspace-card-${theme}`, { fullPage: false });
  });
}

test("a name longer than two lines ends in an ellipsis, with the whole name in its title", async ({
  page,
}, info) => {
  await createWorkspace(page, info, LONGER);
  const menu = await appMenu(page);
  const link = card(menu);
  await expect(name(link)).toHaveAttribute("title", LONGER);
  const { lines, clipped, spills } = await measure(link);
  expect(lines).toBe(2);
  expect(clipped).toBe(true);
  expect(spills).toBe(false);
  // With more than one workspace the card says it switches, and takes you to the list.
  await expect(link).toHaveAccessibleName(`${LONGER} (switch workspace)`);
  await link.click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/\/\?all$/);
});

test("a name with nowhere to break stays inside the card", async ({ page }, info) => {
  await createWorkspace(page, info, UNBROKEN);
  const link = card(await appMenu(page));
  await expect(name(link)).toHaveAttribute("title", UNBROKEN);
  const { lines, spills } = await measure(link);
  expect(lines).toBeLessThanOrEqual(2);
  expect(spills).toBe(false);
});
