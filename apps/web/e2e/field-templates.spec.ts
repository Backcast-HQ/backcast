import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot } from "./support.ts";

// Field templates on the Fields page (ADR 0045, amended at build): a list a person opens; Use opens
// the field editor with the template's rules filled in, saved only when they save. Each Playwright
// project saves its own, keyed e2e_ftemplates_<project>_…, so phone and desktop never change each
// other's.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const keyFor = (project: string) => `e2e_ftemplates_${project}_funnel`;
const labelFor = (project: string) => `E2E field templates ${project} funnel`;

const removeOwn = (project: string) =>
  inDemo((c) =>
    c
      .query("delete from custom_dimensions where key = $1", [keyFor(project)])
      .then(() => undefined),
  );

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info.project.name);
});

test("a field template opens in the editor with its rules, to change and save as the brand's own", async ({
  page,
}, info) => {
  await page.goto(FIELDS);
  const list = page.getByRole("dialog", { name: "Field templates" });
  await clickUntilShown(page.getByRole("button", { name: "Field templates", exact: true }), list);
  await expect(list.getByRole("button", { name: "Use Channel" })).toBeVisible();
  await expect(list.getByRole("button", { name: "Use Campaign type" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "field-templates-list-light", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "field-templates-list-dark", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await list.getByRole("button", { name: "Use Funnel stage" }).click();
  const editor = page.getByRole("dialog", { name: "New field: Funnel stage" });
  await expect(editor).toBeVisible();
  // Its rules are filled in, and the preview sorts the demo's campaigns by them.
  await expect(editor.getByLabel("Key")).toHaveValue("funnel_stage");
  const preview = editor.getByRole("region", { name: "Preview" });
  await expect(preview.getByRole("rowheader", { name: /^Brand/ })).toBeVisible();
  await expect(preview.getByRole("rowheader", { name: /^Retargeting/ })).toBeVisible();
  await expect(preview.getByRole("rowheader", { name: /^Prospecting/ })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "field-templates-editor-light", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "field-templates-editor-dark", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  // The person names it their way and saves it.
  await editor.getByLabel("Name").fill(labelFor(info.project.name));
  await editor.getByLabel("Key").fill(keyFor(info.project.name));
  await editor.getByRole("button", { name: "Save field" }).click();
  await expect(editor).toBeHidden();
  // The list stays open for another; closing it shows the new field.
  await list.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(list).toBeHidden();
  await expect(page.getByRole("heading", { name: labelFor(info.project.name) })).toBeVisible();
});
