import { expect, test, type Locator, type Page } from "@playwright/test";
import { makeMemberBrands } from "./cleanup.ts";
import { DEMO_BRAND_ID } from "./fixtures.ts";
import { appMenu, expectAccessible, screenshot, useTheme } from "./support.ts";

// The menu's brand switcher and brand section. Runs with the create specs (its name ends in
// create.spec.ts), since it gives the e2e user a workspace besides the demo: one it's only a member
// of, with three brands and an archived fourth. The setup step removes it on the next run.

const BRANDS = ["Alder Tea", "Birch Café", "Cedar Goods"] as const;
const ARCHIVED = "Dogwood Archived";

let made: { slug: string; ids: Record<string, string> } | null = null;

test.beforeAll(async ({ request: _ }, info) => {
  made = await makeMemberBrands(
    `nav-${info.project.name}-${Date.now().toString(36)}`,
    BRANDS,
    ARCHIVED,
  );
});

/** The workspace and brand ids, or a skip when there's no system database URL to make them. */
function fixture() {
  test.skip(!made, "needs DATABASE_SYSTEM_URL to make a workspace with several brands");
  if (!made) throw new Error("unreachable");
  const { slug, ids } = made;
  return { slug, brand: (name: string) => `/w/${slug}/b/${ids[name]}` };
}

const switcher = (menu: Locator) =>
  menu.getByRole("group", { name: "Brand", exact: true }).getByRole("button");
const search = (menu: Locator) => menu.getByRole("combobox", { name: "Search brands" });

/** Opens the switcher, clicking again if the first click landed before the page hydrated. */
async function openSwitcher(menu: Locator): Promise<void> {
  await expect(async () => {
    if (!(await search(menu).isVisible())) await switcher(menu).click();
    await expect(search(menu)).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

async function heading(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test("with no brand open, the switcher asks for one and there's no brand section", async ({
  page,
}, info) => {
  const { slug } = fixture();
  await page.goto(`/w/${slug}`);
  await heading(page, "Brands");
  const menu = await appMenu(page);
  await expect(switcher(menu)).toHaveAccessibleName("Choose a brand");
  // Only the workspace's own links.
  await expect(menu.getByRole("navigation")).toHaveCount(1);
  await expect(menu.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "brand-menu-none", { fullPage: false });
});

test("the switcher works by keyboard, and switching keeps the page", async ({ page }) => {
  const { brand } = fixture();
  await page.goto(`${brand("Alder Tea")}/efforts`);
  await heading(page, "Efforts");
  let menu = await appMenu(page);
  const button = switcher(menu);
  await expect(button).toHaveAccessibleName("Alder Tea");
  await expect(button).toHaveAttribute("aria-expanded", "false");
  const section = menu.getByRole("navigation", { name: "Alder Tea" });
  await expect(section.getByRole("link", { name: "Efforts" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Enter opens it, with the search box focused and the brand open marked.
  // A key pressed before the page has hydrated does nothing, so press until the list opens.
  const box = search(menu);
  await expect(async () => {
    if (!(await box.isVisible())) {
      await button.focus();
      await page.keyboard.press("Enter");
    }
    await expect(box).toBeFocused({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const options = menu.getByRole("option");
  // The workspace's brands, by name; never the archived one.
  await expect(options).toHaveText([...BRANDS]);
  await expect(menu.getByRole("option", { name: "Alder Tea" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const activeIs = async (name: string) =>
    expect(box).toHaveAttribute(
      "aria-activedescendant",
      (await menu.getByRole("option", { name }).getAttribute("id")) ?? "",
    );
  await activeIs("Alder Tea");
  await page.keyboard.press("ArrowDown");
  await activeIs("Birch Café");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await activeIs("Cedar Goods");

  // Escape closes the list, back on the button, and leaves the phone menu open.
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await expect(button).toBeFocused();
  await expect(menu).toBeVisible();

  // Typing narrows the list; Enter opens the brand on the same page.
  await page.keyboard.press("ArrowDown");
  await expect(box).toBeFocused();
  await page.keyboard.type("zz");
  await expect(menu.getByRole("status")).toHaveText("No brand matches.");
  await box.fill("");
  await page.keyboard.type("CAFE");
  await expect(options).toHaveText(["Birch Café"]);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${brand("Birch Café")}/efforts$`));
  await heading(page, "Efforts");
  menu = await appMenu(page);
  await expect(switcher(menu)).toHaveAccessibleName("Birch Café");
  await expect(
    menu.getByRole("navigation", { name: "Birch Café" }).getByRole("link", { name: "Efforts" }),
  ).toHaveAttribute("aria-current", "page");
});

test("a click switches too; a page the other brand has no copy of goes to its list", async ({
  page,
}) => {
  const { brand } = fixture();
  await page.goto(`${brand("Cedar Goods")}/settings`);
  await heading(page, "Settings");
  let menu = await appMenu(page);
  await openSwitcher(menu);
  await menu.getByRole("option", { name: "Alder Tea" }).click();
  await expect(page).toHaveURL(new RegExp(`${brand("Alder Tea")}/settings$`));
  await heading(page, "Settings");

  // From the Fields page to the other brand's Fields.
  await page.goto(`${brand("Alder Tea")}/fields`);
  await heading(page, "Fields");
  menu = await appMenu(page);
  await openSwitcher(menu);
  await menu.getByRole("option", { name: "Cedar Goods" }).click();
  await expect(page).toHaveURL(new RegExp(`${brand("Cedar Goods")}/fields$`));

  // The panel holds the search and the brands only: the workspace's Brands link is the list.
  menu = await appMenu(page);
  await openSwitcher(menu);
  await expect(menu.getByRole("link", { name: "All brands" })).toHaveCount(0);
  await expect(
    menu.getByRole("group", { name: "Brand", exact: true }).getByRole("link"),
  ).toHaveCount(0);
  await menu
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Brands" })
    .click();
  await heading(page, "Brands");
});

test("flag-gated pages are in the brand's menu only while their flag is on", async ({ page }) => {
  const { brand } = fixture();
  const base = brand("Alder Tea");
  // Each flag's page is a 404 while it's off.
  const on = async (sub: string) => (await page.request.get(`${base}${sub}`)).status() !== 404;
  const reports = await on("/reports");
  await page.goto(base);
  const menu = await appMenu(page);
  const links = menu.getByRole("navigation", { name: "Alder Tea" }).getByRole("link");
  await expect(links).toHaveText([
    "Overview",
    ...(reports ? ["Reports"] : []),
    "Report",
    "Assistant",
    "Efforts",
    "Engagements",
    "Conversions",
    "Fields",
    "Connections",
    "Sharing",
    "Settings",
  ]);
  await expect(links.first()).toHaveAttribute("aria-current", "page");
});

test("the switcher lists only the brands the person can open", async ({ page }) => {
  const { slug, brand } = fixture();
  await page.goto(brand("Birch Café"));
  let menu = await appMenu(page);
  await openSwitcher(menu);
  // This workspace's open brands: not the archived one, nor another workspace's.
  await expect(menu.getByRole("option")).toHaveText([...BRANDS]);

  // In the demo workspace, the demo's brand alone.
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}`);
  menu = await appMenu(page);
  await openSwitcher(menu);
  await expect(menu.getByRole("option")).toHaveCount(1);
  await expect(menu.getByRole("option")).toContainText("(demo)");

  // A brand the person can't open is a 404, with no brand section for it.
  const archived = made?.ids[ARCHIVED] ?? "";
  const res = await page.goto(`/w/${slug}/b/${archived}`);
  expect(res?.status()).toBe(404);
});

for (const theme of ["light", "dark"] as const) {
  test(`the brand menu and an open switcher are accessible in ${theme} mode`, async ({
    page,
  }, info) => {
    const { brand } = fixture();
    await useTheme(page, theme);
    await page.goto(`${brand("Alder Tea")}/efforts`);
    await heading(page, "Efforts");
    const menu = await appMenu(page);
    await expectAccessible(page);
    await screenshot(page, info, `brand-menu-${theme}`, { fullPage: false });
    await openSwitcher(menu);
    await expect(search(menu)).toBeFocused();
    await expectAccessible(page);
    await screenshot(page, info, `brand-switcher-${theme}`, { fullPage: false });
  });
}
