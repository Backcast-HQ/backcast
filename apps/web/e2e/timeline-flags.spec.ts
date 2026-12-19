import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Timeline flags (ADR 0053) on the demo brand: a note added from the Posts tab's timeline shows as a
// marker under it, tapping the marker lists it, and the Notes list edits and deletes it. Each
// project writes its own note, by its own text, and removes it after.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const text = (project: string) => `E2E launch day (${project}) ${String(process.pid)}`;

async function removeNotes(project: string): Promise<void> {
  await inDemo(async (db) => {
    await db.query("delete from brand_notes where brand_id = $1 and body like $2", [
      DEMO_BRAND_ID,
      `E2E launch day (${project})%`,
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

test("adds a note from a chart, lists it under its marker, and edits and deletes it", async ({
  page,
}, info) => {
  await useTheme(page, "light");
  await page.goto(`${BRAND}/social`);
  await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
  const row = page.getByRole("group", { name: /^Flags under/ });
  await expect(row).toBeVisible();
  await page.getByRole("button", { name: "Add a note", exact: true }).click();
  await page.getByLabel("Note", { exact: true }).fill(text(info.project.name));
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Note added." })).toBeVisible();

  // The note is a marker under its day, the last: tapping it lists it. The row redraws with it
  // once the page has the note, so the tap is tried until the list shows it.
  const list = page.getByRole("region", { name: /^Flags on/ });
  await expect(async () => {
    if (!(await list.getByText(text(info.project.name)).isVisible())) {
      await row.getByRole("button").last().click();
    }
    await expect(list.getByText(text(info.project.name))).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(
    list
      .getByRole("listitem")
      .filter({ hasText: text(info.project.name) })
      .getByText("Note · Internal"),
  ).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "timeline-flags-posts");

  // Notes shows it, internal; it's edited to shared, then deleted.
  await page.goto(`${BRAND}/notes`);
  const item = page.getByRole("listitem").filter({ hasText: text(info.project.name) });
  await expect(item.getByText("Internal")).toBeVisible();
  await item.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Note", { exact: true }).fill(`${text(info.project.name)}, edited`);
  await page.getByLabel(/^Shared/).check();
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Note saved." })).toBeVisible();
  const edited = page
    .getByRole("listitem")
    .filter({ hasText: `${text(info.project.name)}, edited` });
  await expect(edited.getByText("Shared", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "timeline-flags-notes");
  await edited.getByRole("button", { name: "Delete" }).click();
  await edited.getByRole("button", { name: "Delete it" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Note deleted." })).toBeVisible();
  await expect(page.getByText(`${text(info.project.name)}, edited`)).toHaveCount(0);
});
