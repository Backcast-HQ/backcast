import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import {
  appMenu,
  clickUntilShown,
  expectAccessible,
  expectFocusKept,
  screenshot,
  useTheme,
  toast,
} from "./support.ts";

const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;

// Each Playwright project makes and removes its own field, named for it, so phone and desktop
// never change each other's. Every spec field's key starts e2e_.
const keyFor = (project: string) => `e2e_fields_${project}_channel`;
const labelFor = (project: string) => `E2E fields ${project} channel`;

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await inDemo((c) =>
    c
      .query("delete from custom_dimensions where key = $1", [keyFor(info.project.name)])
      .then(() => undefined),
  );
});

async function openNewField(page: Page) {
  await page.goto(FIELDS);
  const dialog = page.getByRole("dialog", { name: "New field" });
  await clickUntilShown(page.getByRole("button", { name: "New field" }), dialog);
  return dialog;
}

test("a field previews as it's written, refuses a broken pattern, and saves", async ({
  page,
}, info) => {
  const dialog = await openNewField(page);
  await dialog.getByLabel("Name").fill(labelFor(info.project.name));
  await expect(dialog.getByLabel("Key")).toHaveValue(keyFor(info.project.name));

  // Rule 1: campaign name starts with "search" gives "Search". The preview follows each keystroke.
  const condition = dialog.getByRole("group", { name: "Rule 1, condition 1" });
  await condition.getByLabel("Rule 1, condition 1: test").selectOption("starts_with");
  await condition.getByLabel("Rule 1, condition 1: value").fill("search");
  await dialog.getByLabel("Then the value is: text").fill("Search");
  const preview = dialog.getByRole("region", { name: "Preview" });
  await expect(preview.getByRole("rowheader", { name: /^Search/ })).toBeVisible();
  await expect(preview.getByRole("rowheader", { name: /\(not set\)/ })).toBeVisible();
  await expect(preview.getByText("Prospecting | Subscriptions")).toBeVisible();

  // A broken pattern is explained where it's typed, and Save holds it back.
  await condition.getByLabel("Rule 1, condition 1: test").selectOption("matches");
  await condition.getByLabel("Rule 1, condition 1: pattern").fill("^search (");
  await expect(dialog.getByText(/missing closing \)/i)).toBeVisible();
  await expect(condition.getByLabel("Rule 1, condition 1: pattern")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await dialog.getByRole("button", { name: "Save field" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/Fix the marked problems first/);

  await condition.getByLabel("Rule 1, condition 1: pattern").fill("^search \\|");
  await dialog.getByLabel("When no rule matches, the value is: kind").selectOption("value");
  await dialog.getByLabel("When no rule matches, the value is: text").fill("Other");
  await expect(preview.getByRole("rowheader", { name: /^Other/ })).toBeVisible();
  await expect(preview.getByText("Every campaign gets a value.")).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "fields-editor");
  await dialog.getByRole("button", { name: "Save field" }).click();
  const named = `Field “${labelFor(info.project.name)}”`;
  await expect(toast(page)).toHaveText(`${named} added.`);
  await expect(dialog).toBeHidden();

  const card = page.getByRole("region", { name: labelFor(info.project.name) });
  await expect(card.getByRole("rowheader", { name: /^Search/ })).toBeVisible();
  await expect(card.locator("dl")).toContainText(/Reads:\s*Campaign name/);
  await screenshot(page, info, "fields-card");

  // Off, then on again.
  const toggle = card.getByRole("switch", {
    name: `Use ${labelFor(info.project.name)} in reports`,
  });
  await toggle.click();
  await expect(toast(page)).toHaveText(`${named} turned off.`);
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(card.getByText("Off", { exact: true }).first()).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");

  await card.getByRole("button", { name: "Remove field" }).click();
  // The question takes focus, and turned down gives it back.
  await expectFocusKept(page, card.getByRole("group", { name: /^Remove / }));
  await card.getByRole("button", { name: "Keep it" }).click();
  await expectFocusKept(page, card.getByRole("button", { name: "Remove field" }));
  // By keyboard: focus moves to a heading further up, and only a keyboard press scrolls to it.
  await card.getByRole("button", { name: "Remove field" }).press("Enter");
  await card.getByRole("button", { name: "Remove", exact: true }).press("Enter");
  await expect(toast(page)).toHaveText(`${named} removed.`);
  await expect(card).toHaveCount(0);
  await expectFocusKept(page);
});

test("a rule matches all or any of its conditions, with a group inside", async ({ page }, info) => {
  const dialog = await openNewField(page);
  await dialog.getByLabel("Name").fill(labelFor(info.project.name));
  const preview = dialog.getByRole("region", { name: "Preview" });

  // Platform is google-ads, and (name contains brand, or contains coffee).
  const first = dialog.getByRole("group", { name: "Rule 1, condition 1" });
  await first.getByLabel("Rule 1, condition 1: field").selectOption("platform");
  await first.getByLabel("Rule 1, condition 1: test").selectOption("is");
  await first.getByLabel("Rule 1, condition 1: value").fill("google-ads");
  await dialog.getByRole("button", { name: "Add a group" }).click();
  const group = dialog.getByRole("group", { name: "Rule 1, group 2" });
  await expect(group.getByLabel("Rule 1, group 2: all or any of these are true")).toHaveValue(
    "any",
  );
  await group.getByLabel("Rule 1, group 2, condition 1: value").fill("brand");
  await group.getByLabel("Rule 1, group 2, condition 2: value").fill("coffee");
  await expect(group.getByText("or", { exact: true })).toBeVisible();
  await dialog.getByLabel("Then the value is: text").fill("Picked");
  await expect(preview.getByRole("rowheader", { name: /^Picked\s*2 campaigns/ })).toBeVisible();
  await expect(preview.getByText("Performance Max | All products")).toBeVisible();

  // Any: google-ads, or either name, so Performance Max is picked too.
  await dialog.getByLabel("Rule 1: all or any of these are true").selectOption("any");
  await expect(preview.getByRole("rowheader", { name: /^Picked\s*3 campaigns/ })).toBeVisible();
  await expect(preview.getByText("Performance Max | All products")).toBeHidden();
  await expectAccessible(page);
  await dialog.getByLabel("Rule 1: all or any of these are true").scrollIntoViewIfNeeded();
  await screenshot(page, info, "fields-any-group-light");
  // Dark too, switched in place as the theme toggle does, so the open editor keeps its state.
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "fields-any-group-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await dialog.getByRole("button", { name: "Save field" }).click();
  await expect(dialog).toBeHidden();
  const card = page.getByRole("region", { name: labelFor(info.project.name) });
  await card.getByText("1 rule").click();
  await expect(
    card.getByText(
      "Platform is “google-ads”, or (Campaign name contains “brand”, or Campaign name contains “coffee”)",
    ),
  ).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the Fields page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(FIELDS);
    await expect(page.getByRole("heading", { level: 1, name: "Fields" })).toBeVisible();
    const menu = await appMenu(page);
    await expect(menu.getByRole("link", { name: "Fields", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // On a phone the menu is still open, so the check covers it too.
    await expectAccessible(page);
    // The page itself in the screenshot, without the phone menu over it.
    if (await page.getByRole("dialog", { name: "Menu" }).isVisible())
      await page.keyboard.press("Escape");
    await screenshot(page, info, `fields-${theme}`);
  });
}

test("each section of the Fields page is a tab of its own, kept in the address", async ({
  page,
}) => {
  await page.goto(FIELDS);
  const tabs = page.getByRole("navigation", { name: "Fields sections" });
  const tab = (name: string) => tabs.getByRole("link", { name, exact: true });
  await expect(tab("Fields")).toHaveAttribute("aria-current", "page");
  // The page's own actions are the Fields tab's.
  await expect(page.getByRole("button", { name: "New field" })).toBeVisible();

  await tab("Lookups").click();
  await expect(page).toHaveURL(new RegExp(`${FIELDS}\\?tab=lookups$`));
  await expect(tab("Lookups")).toHaveAttribute("aria-current", "page");
  await expect(tab("Fields")).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { level: 2, name: "Lookups" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New field" })).toHaveCount(0);

  await tab("Custom metrics").click();
  await expect(page).toHaveURL(new RegExp(`${FIELDS}\\?tab=metrics$`));
  await expect(page.getByRole("heading", { level: 2, name: "Custom metrics" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Lookups" })).toHaveCount(0);

  await tab("From your sources").click();
  await expect(page).toHaveURL(new RegExp(`${FIELDS}\\?tab=sources$`));
  await expect(page.getByRole("region", { name: "From your sources" })).toBeVisible();

  // A reload keeps the tab; back goes to the one before.
  await page.reload();
  await expect(tab("From your sources")).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${FIELDS}\\?tab=metrics$`));

  // A tab that doesn't exist is Fields.
  await page.goto(`${FIELDS}?tab=nonsense`);
  await expect(tab("Fields")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "New field" })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the Lookups tab is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(`${FIELDS}?tab=lookups`);
    await expect(page.getByRole("heading", { level: 2, name: "Lookups" })).toBeVisible();
    if (await page.getByRole("dialog", { name: "Menu" }).isVisible())
      await page.keyboard.press("Escape");
    // The tab row scrolls within itself on a phone; the page never scrolls sideways.
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(wide).toBe(false);
    await expectAccessible(page);
    await screenshot(page, info, `fields-tabs-lookups-${theme}`);
  });
}
