import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot, toast, useTheme } from "./support.ts";

// Lookups on the Fields page (ADR 0043, step 5), on by default: make one over GA4's event names,
// paste two names in after a preview, save it, and download it; undo a change, copy it, read it
// from a field, share it with every brand and reset to that. Each project and theme makes and
// removes its own lookups, keyed e2elk_<project>_<theme>…, so none changes another's.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const keyFor = (info: TestInfo, theme: string) => `e2elk_${project(info)}_${theme}`;
const labelFor = (info: TestInfo, theme: string) =>
  `E2E lookups ${project(info)} ${theme} event name`;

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
    await page.goto(`${FIELDS}?tab=lookups`);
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

/** Makes a lookup over GA4's event names with two entries, through the page, and returns its card. */
async function makeLookup(page: Page, key: string, label: string) {
  await page.goto(`${FIELDS}?tab=lookups`);
  const dialog = page.getByRole("dialog", { name: "New lookup" });
  await clickUntilShown(page.getByRole("button", { name: "New lookup" }), dialog);
  await dialog.getByLabel("Source").selectOption("ga4");
  await dialog.getByLabel("Dimension").selectOption("web.event_name");
  await dialog.getByLabel("Name", { exact: true }).fill(label);
  await dialog.getByLabel("Key", { exact: true }).fill(key);
  await dialog.getByRole("button", { name: "Make lookup" }).click();
  await expect(dialog).toBeHidden();
  const card = page.getByRole("region", { name: label, exact: true });
  await card.getByText("Paste or import a list", { exact: true }).click();
  await card.getByLabel(/Two columns/).fill("generate_lead\tLead form\npage_view\tPage view");
  await card.getByRole("button", { name: "Preview" }).click();
  await card.getByRole("button", { name: "Put it in the list" }).click();
  await card.getByRole("button", { name: "Save lookup" }).click();
  // Saved: the card comes back from the server with its log, and no draft.
  await expect(card.getByText("Change log (2)", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Save lookup" })).toHaveCount(0);
  return card;
}

for (const theme of ["light", "dark"] as const) {
  test(`a lookup's change is undone, it's copied, shared and reset, and fields read it, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const key = `${keyFor(info, theme)}_more`;
    const label = `E2E lookups ${project(info)} ${theme} forms`;
    const card = await makeLookup(page, key, label);

    // Rename an entry, then undo that change from the log.
    await card.getByLabel("Name, row 2").fill("Page views");
    await card.getByRole("button", { name: "Save lookup" }).click();
    await expect(card.getByText("Change log (3)", { exact: true })).toBeVisible();
    await card.getByText("Change log (3)", { exact: true }).click();
    await expect(card.getByText(/^Renamed 1 entry/)).toBeVisible();
    await card
      .getByRole("button", { name: /^Undo the change of/ })
      .first()
      .click();
    await expect(toast(page)).toContainText("is back as it was");
    await expect(card.getByLabel("Name, row 2")).toHaveValue("Page view");
    await card.getByText(/^Change log \(4\)/).click();
    await card
      .getByRole("button", { name: /^Undo the change of/ })
      .first()
      .scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `lookups-log-${theme}`, { fullPage: false });

    // Copy it to another source, with its entries.
    const copy = page.getByRole("dialog", { name: `Copy ${label} to another source` });
    await clickUntilShown(card.getByRole("button", { name: "Copy to another source" }), copy);
    await copy.getByLabel("Name", { exact: true }).fill(`${label} copy`);
    await expectAccessible(page);
    await copy.getByRole("button", { name: "Copy lookup" }).click();
    await expect(toast(page)).toContainText("copied with its entries");

    // A field's rule can read it, on the Fields tab.
    const tabs = page.getByRole("navigation", { name: "Fields sections" });
    await tabs.getByRole("link", { name: "Fields", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${FIELDS}$`));
    const editor = page.getByRole("dialog", { name: "New field" });
    await clickUntilShown(page.getByRole("button", { name: "New field" }), editor);
    const field = editor.getByLabel("Rule 1, condition 1: field");
    await expect(
      field.locator("option", { hasText: `${label} (lookup · Google Analytics 4)` }),
    ).toHaveCount(1);
    await editor.getByRole("button", { name: "Cancel" }).click();
    await tabs.getByRole("link", { name: "Lookups" }).click();
    await expect(page).toHaveURL(new RegExp(`${FIELDS}\\?tab=lookups$`));

    // Save it as a workspace lookup, then reset the brand's to it.
    await card.getByRole("button", { name: "Save as template" }).click();
    await expect(toast(page)).toContainText("is now a workspace lookup");
    await expect(card.getByText("Changed for this brand", { exact: true })).toBeVisible();
    await card.getByRole("button", { name: "Reset to the workspace's" }).click();
    await card.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(toast(page)).toContainText("is the workspace's again");
    await expect(card.getByText("Workspace lookup", { exact: true })).toBeVisible();
    await expect(card.getByRole("button", { name: "Change for this brand" })).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `lookups-template-${theme}`, { fullPage: false });
  });
}
