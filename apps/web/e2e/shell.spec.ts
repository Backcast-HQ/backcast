import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import {
  appMenu,
  clickUntilShown,
  expectAccessible,
  followMenuLink,
  openMenu,
  openPaste,
  screenshot,
  type Theme,
  useTheme,
} from "./support.ts";

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`the app shell is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^(?!.*dark)/);
    await expectAccessible(page);
    await screenshot(page, info, `shell-${theme}`);
  });
}

test("the phone menu opens as a modal and closes with Escape", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the menu button is phone-only");
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(menu.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "shell-menu");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("the phone menu closes on a link to the current page", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the menu button is phone-only");
  await page.goto("/");
  const menu = await openMenu(page);
  await menu.getByRole("link", { name: "Brands" }).click();
  await expect(menu).toBeHidden();
});

test("the phone menu closes when the sidebar takes over", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the menu button is phone-only");
  await page.goto("/");
  await openMenu(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
  // The page isn't left inert behind an invisible modal.
  await page.getByRole("complementary").getByRole("link", { name: "Brands" }).click();
});

test("the foot of the menu names the running version and links its release", async ({ page }) => {
  await page.goto("/");
  // The e2e server sets no BACKCAST_VERSION, as a build from a checkout doesn't.
  const version = (await appMenu(page)).getByRole("link", { name: "Backcast dev" });
  await expect(version).toBeVisible();
  await expect(version).toHaveAttribute("href", "https://github.com/Backcast-HQ/backcast/releases");
});

test("the theme toggle switches and remembers", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one width is enough");
  await useTheme(page, "light");
  await page.goto("/");
  await page.getByRole("button", { name: "Dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(await page.evaluate(() => localStorage.getItem("backcast-theme"))).toBe("dark");
});

// The demo brand's Efforts page: hundreds of efforts, many screens long.
const LONG = "/w/demo/b/8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002/efforts";

for (const theme of ["light", "dark"] satisfies Theme[]) {
  // With a brand open the menu has the brand's pages too, taller than the sidebar on a laptop
  // screen: the card must keep the workspace's name, not shrink it away.
  test(`the workspace card shows only the workspace's name with a brand open, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto("/w/demo/b/8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002");
    await expect(page.getByRole("heading", { name: "Key numbers" })).toBeVisible();
    const menu = await appMenu(page);
    // "(switch workspace)" when a create spec has made another, "(workspace list)" otherwise.
    const card = menu.getByRole("link", { name: /^Demo \((switch workspace|workspace list)\)$/ });
    // No "Workspace" label: the initials, the name and the link's sr-only words.
    await expect(card).toHaveText(/^DEDemo\(/);
    const name = card.locator("[title]");
    await expect(name).toHaveAttribute("title", "Demo");
    await expect(name).toBeVisible();
    const { height, lineHeight } = await name.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      lineHeight: parseFloat(getComputedStyle(el).lineHeight),
    }));
    expect(height).toBeGreaterThanOrEqual(lineHeight - 1);
    await expectAccessible(page);
    await screenshot(page, info, `workspace-card-brand-${theme}`, { fullPage: false });
  });
}

const bottom = (box: { y: number; height: number } | null) => (box ? box.y + box.height : 0);

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`the sidebar fills the whole height of a long page in ${theme} mode`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "desktop", "the sidebar is desktop-only");
    await useTheme(page, theme);
    await page.goto(LONG);
    await expect(page.getByRole("heading", { level: 1, name: "Efforts" })).toBeVisible();
    const sidebar = page.getByRole("complementary");
    const size = () =>
      page.evaluate(() => ({
        doc: document.documentElement.scrollHeight,
        view: window.innerHeight,
        scrolled: window.scrollY,
      }));
    const { doc, view } = await size();
    expect(doc).toBeGreaterThan(view * 2);
    // Its background runs from the top of the document to the bottom, not one screen's worth.
    const box = await sidebar.boundingBox();
    expect(box?.y).toBe(0);
    expect(bottom(box)).toBeGreaterThanOrEqual(doc - 1);
    // At the bottom of the page the menu is still in view, on the sidebar's background.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(sidebar.getByRole("navigation", { name: "Main" })).toBeInViewport();
    const { scrolled } = await size();
    const after = await sidebar.boundingBox();
    expect(bottom(after)).toBeGreaterThanOrEqual(view - 1);
    expect(scrolled + bottom(after)).toBeGreaterThanOrEqual(doc - 1);
    await screenshot(page, info, `shell-long-${theme}`);
  });

  test(`the phone menu's background fills it, however long, in ${theme} mode`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "phone", "the menu button is phone-only");
    await useTheme(page, theme);
    // A short screen, so the menu is taller than it and scrolls.
    await page.setViewportSize({ width: 375, height: 420 });
    await page.goto(LONG);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const menu = await openMenu(page);
    const panel = menu.locator("> div");
    const content = await menu.evaluate((dialog) => dialog.scrollHeight);
    expect(content).toBeGreaterThan(420);
    expect((await panel.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(content - 1);
    // Its foot, the theme toggle, sits on the panel's background.
    const toggle = menu.getByRole("button", { name: /mode$/ });
    await toggle.scrollIntoViewIfNeeded();
    await expect(toggle).toBeInViewport();
    expect(bottom(await toggle.boundingBox())).toBeLessThanOrEqual(
      bottom(await panel.boundingBox()),
    );
    await expectAccessible(page);
    await screenshot(page, info, `shell-menu-long-${theme}`, { fullPage: false });
  });
}

// The assistant's launcher sits at the foot of every brand page. Moving focus through a page never
// leaves the focused control under it (WCAG 2.4.11): below 1024px it sits in a bar the page scrolls
// behind, and scrolling stops short of it at any width. Pages from the add-a-connection flow and
// the brand's longest forms.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const LAUNCHER_PAGES = [
  `${BRAND}/connections/new?provider=meta-ads`,
  `${BRAND}/connections`,
  `${BRAND}/settings`,
  `${BRAND}/conversions`,
  `${BRAND}/engagements`,
];

test.describe("the assistant launcher", () => {
  test.beforeAll(async ({ request }) => {
    await makeDemoAdmin(request);
  });

  test("never covers a focused control", async ({ page }) => {
    test.setTimeout(180_000);
    for (const path of LAUNCHER_PAGES) {
      await page.goto(path);
      const launcher = page.getByRole("button", { name: "Assistant", exact: true });
      await expect(launcher).toBeVisible();
      // Each control in the page, in order, focused as the keyboard would move to it.
      const covered = await page.evaluate(() => {
        const button = document.querySelector("[data-assistant-launcher]");
        if (!button) return ["no launcher"];
        const found: string[] = [];
        const controls = document.querySelectorAll<HTMLElement>(
          "main a[href], main button, main input:not([type=hidden]), main select, main textarea, main summary",
        );
        for (const el of controls) {
          if (el === button || el.closest("dialog") || el.getClientRects().length === 0) continue;
          el.focus();
          if (document.activeElement !== el) continue;
          const r = el.getBoundingClientRect();
          const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
          // Its foot, just inside, where the launcher would cover it first.
          const y = Math.min(r.bottom - 2, innerHeight - 1);
          const top = document.elementFromPoint(x, y);
          const b = button.getBoundingClientRect();
          const under =
            r.bottom > b.top && r.top < b.bottom && r.right > b.left && r.left < b.right;
          if (under || top?.closest("[data-assistant-launcher], [data-assistant-bar]")) {
            found.push(
              `${el.tagName} "${(el.textContent ?? el.getAttribute("aria-label") ?? "").trim().slice(0, 40)}"`,
            );
          }
        }
        return found;
      });
      expect(covered, path).toEqual([]);
    }
  });

  test("the phone's top bar never covers a control focus moves back up to", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "phone", "the bar shows below 1024px");
    for (const path of [`${BRAND}/connections`, `${BRAND}/engagements`, `${BRAND}/conversions`]) {
      await page.goto(path);
      const covered = await page.evaluate(() => {
        const bar = document.querySelector("[data-top-bar]")?.getBoundingClientRect().bottom ?? 0;
        const found = bar > 0 ? [] : ["no top bar"];
        const controls = [
          ...document.querySelectorAll<HTMLElement>(
            "main a[href], main button, main input:not([type=hidden]), main select, main summary",
          ),
        ].reverse();
        window.scrollTo(0, document.body.scrollHeight);
        for (const el of controls) {
          if (el.closest("dialog") || el.getClientRects().length === 0) continue;
          el.focus();
          if (document.activeElement !== el) continue;
          if (el.getBoundingClientRect().top < bar) found.push((el.textContent ?? "").slice(0, 40));
        }
        return found;
      });
      expect(covered, path).toEqual([]);
    }
  });

  test("its open panel never covers a focused control", async ({ page }, info) => {
    test.setTimeout(180_000);
    // On a phone the panel is modal, so the rest is one width's work: beside the page, then over it.
    test.skip(info.project.name !== "desktop", "sizes the window itself");

    await page.goto(`${BRAND}/reports`);
    const report = page.locator(`main a[href*="/reports/"]`).first();
    const paths = [
      BRAND,
      `${BRAND}/social`,
      `${BRAND}/connections`,
      `${(await report.getAttribute("href")) ?? ""}/edit`,
    ];
    for (const size of [
      { width: 1280, height: 900 },
      { width: 1280, height: 720 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
    ]) {
      await page.setViewportSize(size);
      for (const path of paths) {
        await page.goto(path);
        const panel = page.getByRole("dialog", { name: "Assistant" });
        await clickUntilShown(page.getByRole("button", { name: "Assistant", exact: true }), panel);
        const covered = await page.evaluate(() => {
          const found: string[] = [];
          let checked = 0;
          const controls = document.querySelectorAll<HTMLElement>(
            "main a[href], main button, main input:not([type=hidden]), main select, main textarea, main summary",
          );
          for (const el of controls) {
            if (el.closest("dialog") || el.getClientRects().length === 0) continue;
            el.focus();
            if (document.activeElement !== el) continue;
            checked += 1;
            const r = el.getBoundingClientRect();
            const seen = [0.02, 0.25, 0.5, 0.75, 0.98].some((across) =>
              [0.1, 0.5, 0.9].some((down) => {
                const at = document.elementFromPoint(
                  r.left + r.width * across,
                  r.top + r.height * down,
                );
                return at !== null && (el.contains(at) || at.contains(el));
              }),
            );
            if (!seen) {
              found.push(
                `${el.tagName} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 40)}"`,
              );
            }
          }
          return checked > 5 ? found : [`only ${checked} controls`];
        });
        expect(covered, `${path} at ${size.width} x ${size.height}`).toEqual([]);
      }
    }
    // The page is as wide as before once it's closed.
    await page.setViewportSize({ width: 1280, height: 900 });
    const wide = async () => (await page.locator("#main").boundingBox())?.width ?? 0;
    const beside = await wide();
    await page.getByRole("button", { name: "Close the assistant" }).first().click();
    await expect.poll(wide).toBeGreaterThan(beside + 400);
  });

  for (const theme of ["light", "dark"] satisfies Theme[]) {
    test(`stays out of the page's way in ${theme} mode`, async ({ page }, info) => {
      await useTheme(page, theme);
      await page.goto(`${BRAND}/connections/new?provider=meta-ads`);
      await expect(page.getByRole("button", { name: "Assistant", exact: true })).toBeVisible();
      await openPaste(page);
      await page.getByRole("button", { name: "Check and continue" }).focus();
      await expectAccessible(page);
      await screenshot(page, info, `assistant-launcher-${theme}`, { fullPage: false });
    });
  }
});

// Tabs for two brands must differ (WCAG 2.4.2): a brand's pages name the brand, a workspace's the
// workspace, and moving between them inside the app changes it.
test("the tab names the brand or workspace it's on", async ({ page }) => {
  // Wholly loaded first: a link followed while the page still streams can wait on it for long.
  await page.goto(BRAND, { waitUntil: "networkidle" });
  await expect(page).toHaveTitle("Overview · Fernhill Coffee Roasters (demo) · Backcast");
  await followMenuLink(page, "Reports");
  // As long as a first visit to a page takes to compile, on a busy machine.
  await expect(page).toHaveTitle("Reports · Fernhill Coffee Roasters (demo) · Backcast", {
    timeout: 60_000,
  });
  await page.goto("/w/demo");
  await expect(page).toHaveTitle("Brands · Demo · Backcast");
  await page.goto("/w/demo/health");
  await expect(page).toHaveTitle("Health · Demo · Backcast");
  await page.goto("/w/demo/settings/members");
  await expect(page).toHaveTitle("Members · Demo · Backcast");
  // A brand that isn't there says nothing of itself.
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID.slice(0, -3)}999`);
  await expect(page).toHaveTitle("Page not found · Backcast");
});
