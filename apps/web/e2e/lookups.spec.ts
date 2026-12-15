import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot, toast, useTheme } from "./support.ts";

// Lookups on the Fields page (ADR 0043, step 5), behind BACKCAST_LOOKUP_TABLES, which the
// Playwright config turns on: make one over GA4's event names, paste two names in after a
// preview, save it, and download it. Each project and theme makes and removes its own lookup,
// keyed e2elk_<project>_<theme>, so none changes another's.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const keyFor = (info: TestInfo, theme: string) => `e2elk_${project(info)}_${theme}`;
const labelFor = (info: TestInfo, theme: string) => `E2E ${project(info)} ${theme} event name`;

const removeOwn = (info: TestInfo) =>
  inDemo((c) =>
    c
      .query("delete from lookup_tables where key like $1", [`e2elk_${project(info)}_%`])
      .then(() => undefined),
  );

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

for (const theme of ["light", "dark"] as const) {
  test(`a lookup names GA4's event names from a pasted list, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(FIELDS);
    const dialog = page.getByRole("dialog", { name: "New lookup" });
    await clickUntilShown(page.getByRole("button", { name: "New lookup" }), dialog);
    await dialog.getByLabel("Source").selectOption("ga4");
    await dialog.getByLabel("Dimension").selectOption("web.event_name");
    await dialog.getByLabel("Name", { exact: true }).fill(labelFor(info, theme));
    await dialog.getByLabel("Key", { exact: true }).fill(keyFor(info, theme));
    await expect(dialog.getByRole("radio", { name: "Keep the raw value" })).toBeChecked();
    await expectAccessible(page);
    await screenshot(page, info, `lookups-new-${theme}`, { fullPage: false });
    await dialog.getByRole("button", { name: "Make lookup" }).click();
    await expect(dialog).toBeHidden();

    const card = page.getByRole("region", { name: labelFor(info, theme), exact: true });
    await expect(card.getByText(/^No entries yet\. Add a value/)).toBeVisible();
    await card.getByText("Paste or import a list", { exact: true }).click();
    await card
      .getByLabel(/Two columns/)
      .fill("Event name\tName\ngenerate_lead\tLead form\npage_view\tPage view\n\tNo key");
    await card.getByRole("button", { name: "Preview" }).click();
    await expect(card.getByText("Added: 2", { exact: true })).toBeVisible();
    await expect(card.getByText("Refused: 1", { exact: true })).toBeVisible();
    await card.getByRole("button", { name: "Put it in the list" }).click();
    await expect(card.getByLabel("Name, row 2")).toHaveValue("Page view");
    await card.getByRole("button", { name: "Save lookup" }).click();
    await expect(toast(page)).toContainText("saved");

    const saved = page.getByRole("region", { name: labelFor(info, theme), exact: true });
    await expect(saved.getByText("Showing 2 of 2 entries.", { exact: true })).toBeVisible();
    await saved.getByText("Change log (2)", { exact: true }).click();
    await expect(
      saved.getByText("Imported from a paste or a file.", { exact: true }),
    ).toBeVisible();
    const download = page.waitForEvent("download");
    await saved.getByRole("button", { name: "Download CSV" }).click();
    expect((await download).suggestedFilename()).toBe(`${keyFor(info, theme)}.csv`);
    await saved.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `lookups-card-${theme}`, { fullPage: false });

    // The values the demo's GA4 property reported with no name, biggest first; name one in place.
    await saved.getByText("Values without a name", { exact: true }).click();
    const unnamed = saved.getByRole("region", { name: "Values without a name" });
    await expect(
      saved.getByText(/in the last 90 days is under a value with no name/),
    ).toBeVisible();
    await expect(unnamed.getByRole("rowheader", { name: "page_view" })).toHaveCount(0);
    const first = unnamed.getByRole("rowheader").first();
    const value = (await first.textContent()) ?? "";
    await unnamed.getByLabel(`Name for ${value}`).locator("visible=true").fill("Named in place");
    await unnamed.getByRole("button", { name: "Add" }).locator("visible=true").first().click();
    await expect(
      unnamed.getByText("In the list", { exact: true }).locator("visible=true"),
    ).toBeVisible();
    await expect(saved.getByText(/^Unsaved changes\./)).toBeVisible();
    await unnamed.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `lookups-unnamed-${theme}`, { fullPage: false });
  });
}
