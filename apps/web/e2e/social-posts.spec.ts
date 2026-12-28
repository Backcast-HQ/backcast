import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The Posts tab (ADR 0052) on the demo's YouTube channel, whose post snapshots are running totals
// of its per-video days: the activity timeline with its post days, the top posts at 7 days, and
// each category of a field over posts. Each project makes its own field, sets one post's category
// by hand, and removes the field and the lookups the pick made.
const PAGE = `/w/demo/b/${DEMO_BRAND_ID}/social`;
const fieldKey = (project: string) => `e2e_posts_${project}`;

async function removeField(project: string): Promise<void> {
  const key = fieldKey(project);
  await inDemo(async (db) => {
    await db.query("delete from lookup_tables where brand_id = $1 and key like $2", [
      DEMO_BRAND_ID,
      `${key}\\_%`,
    ]);
    await db.query("delete from custom_dimensions where brand_id = $1 and key = $2", [
      DEMO_BRAND_ID,
      key,
    ]);
  });
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeField(info.project.name);
  await inDemo(async (db) => {
    await db.query(
      `insert into custom_dimensions (workspace_id, id, brand_id, key, label, rules, fallback, enabled)
       values ($1, gen_random_uuid(), $2, $3, 'Video type (e2e)', $4::jsonb, $5::jsonb, true)`,
      [
        DEMO_WORKSPACE_ID,
        DEMO_BRAND_ID,
        fieldKey(info.project.name),
        JSON.stringify([
          { when: [{ field: "post.format", op: "is", value: "short" }], then: { value: "Shorts" } },
          { when: [{ field: "post.format", op: "is", value: "live" }], then: { value: "Live" } },
        ]),
        JSON.stringify({ value: "Long-form" }),
      ],
    );
  });
});

test.afterAll(async ({ request: _ }, info) => {
  await removeField(info.project.name);
});

for (const theme of ["light", "dark"] as const) {
  test(`shows what went out beside how the channel did, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${PAGE}?field=${fieldKey(info.project.name)}`);
    await expect(page.getByRole("heading", { level: 1, name: "Social posts" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
    // A day posts went out lists them with their numbers.
    const days = page.getByRole("group", { name: "Days posts went out" }).getByRole("button");
    await expect(days.first()).toBeVisible();
    await days.first().click();
    await expect(days.first()).toHaveAttribute("aria-pressed", "true");
    // Top posts at 7 days, with their numbers.
    const top = page
      .getByRole("heading", { name: "Top posts" })
      .locator("..")
      .getByRole("listitem");
    await expect(top.first()).toBeVisible();
    await expect(top.first().getByText("Views", { exact: true })).toBeVisible();
    // The first 10, and the rest behind a button that says how many there are.
    await expect(top).toHaveCount(10);
    // By category: the field's categories, each against the period before.
    const table = page.getByRole("table", { name: /Video type \(e2e\)/ });
    await expect(table.getByRole("rowheader").first()).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `posts-${theme}`);
  });
}

test("shows the rest of the posts on request, and moves focus to the first one revealed", async ({
  page,
}) => {
  await page.goto(PAGE);
  const list = page.getByRole("list", { name: "Top posts" });
  await expect(list.getByRole("listitem")).toHaveCount(10);
  const more = page.getByRole("button", { name: /^Show all \d+ posts$/ });
  const total = Number(/\d+/.exec((await more.textContent()) ?? "")?.[0]);
  expect(total).toBeGreaterThan(10);
  await more.click();
  await expect(list.getByRole("listitem")).toHaveCount(total);
  await expect(more).toHaveCount(0);
  await expect(list.getByRole("listitem").nth(10)).toBeFocused();
  await expectAccessible(page);
});

test("shows the rest of the posts before the page's scripts have loaded", async ({ page }) => {
  // What a slow connection does, and a busy machine: the button is there, its script isn't yet.
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto(`${PAGE}?range=90&rank=engagements`, { waitUntil: "commit" });
  const list = page.getByRole("list", { name: "Top posts" });
  const more = page.getByRole("button", { name: /^Show all \d+ posts$/ });
  const total = Number(/\d+/.exec((await more.textContent()) ?? "")?.[0]);
  await more.click();
  await expect(list.getByRole("listitem")).toHaveCount(total);
  await expect(list.getByRole("listitem").nth(10)).toBeFocused();
  // The view is as it was, and stays so once the scripts are in.
  expect(new URL(page.url()).searchParams.get("rank")).toBe("engagements");
  release();
  await page.waitForLoadState("networkidle");
  await expect(more).toHaveCount(0);
  await expect(list.getByRole("listitem")).toHaveCount(total);
  await expect(list.getByRole("listitem").nth(10)).toBeFocused();
});

test("sets a post's category by hand, which wins over the field's rules", async ({
  page,
}, info) => {
  await page.goto(`${PAGE}?field=${fieldKey(info.project.name)}`);
  const top = page.getByRole("list", { name: "Top posts" }).getByRole("listitem");
  const first = top.first();
  const set = page.getByText("Tutorial (set by hand)").first();
  // Typed and clicked before the page hydrates, the box is reset and the click does nothing (on a
  // cold `next dev`), so it types and clicks again until the pick shows. Setting it twice is the
  // same as once.
  await expect(async () => {
    if (!(await set.isVisible())) {
      await first
        .getByRole("combobox", { name: /Video type \(e2e\) of this post/ })
        .fill("Tutorial", { timeout: 2_000 });
      await first.getByRole("button", { name: "Set" }).click({ timeout: 2_000 });
    }
    await expect(set).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Use the rules" }).first()).toBeVisible();
  await expectAccessible(page);
});
