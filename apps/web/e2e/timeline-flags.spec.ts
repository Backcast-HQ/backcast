import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Timeline flags (ADR 0053) on the demo brand: a note added from the Posts tab's timeline shows as a
// marker under it, tapping the marker lists it, and the Notes list edits and deletes it. Each
// project writes its own note, by its own text, and removes it after. A note can be edited and
// deleted from the chart too.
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

test("no two markers overlap, and each is big enough to tap", async ({ page }) => {
  await page.goto(`${BRAND}/social`);
  const markers = page.getByRole("group", { name: /^Flags under/ }).getByRole("button");
  await expect(markers.first()).toBeVisible();
  const boxes = await markers.evaluateAll((all) =>
    all.map((el) => el.getBoundingClientRect()).map((r) => [r.left, r.right, r.height] as const),
  );
  expect(boxes.length).toBeGreaterThan(3);
  boxes.forEach(([left, right, height], i) => {
    expect(right - left).toBeGreaterThanOrEqual(24);
    expect(height).toBeGreaterThanOrEqual(24);
    // A hair of rounding aside, each starts where the one before has ended.
    if (i > 0) expect(left).toBeGreaterThanOrEqual((boxes[i - 1]?.[1] ?? 0) - 0.1);
  });
});

test("edits and deletes a note from the chart, keeping where it's shown", async ({
  page,
}, info) => {
  const said = `${text(info.project.name)} scoped`;
  // A note on each organic account of the demo brand, scoped to it: the Posts tab shows its own.
  let seeded: { id: string; connection_id: string }[] = [];
  await inDemo(async (db) => {
    // Left by an earlier run of this test that didn't finish: it reads its own notes only.
    await db.query("delete from brand_notes where brand_id = $1 and body like $2", [
      DEMO_BRAND_ID,
      `${said}%`,
    ]);
    const { rows } = await db.query<{ id: string; connection_id: string }>(
      `insert into brand_notes (workspace_id, id, brand_id, starts_on, body, connection_id)
       select c.workspace_id, gen_random_uuid(), c.brand_id, '2026-12-10', $2, c.id
         from connections c
        where c.brand_id = $1 and c.provider in ('youtube', 'facebook-pages', 'instagram', 'linkedin-pages')
       returning id, connection_id`,
      [DEMO_BRAND_ID, said],
    );
    seeded = rows;
  });
  expect(seeded.length).toBeGreaterThan(0);
  // One of the demo's own accounts, named in the address: another spec can add an account to the
  // brand while this runs (youtube.spec.ts's), and the tab's default would move to it (#563).
  let source: string | undefined;
  await inDemo(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      "select id from connections where id = any($1::uuid[]) and name not like 'E2E%' order by name limit 1",
      [seeded.map((s) => s.connection_id)],
    );
    source = rows[0]?.id;
  });
  if (!source) throw new Error("the demo brand has no organic account of its own");
  await useTheme(page, "light");
  await page.goto(`${BRAND}/social?source=${source}`);
  const row = page.getByRole("group", { name: /^Flags under/ });
  await expect(row).toBeVisible();
  const list = page.getByRole("region", { name: /^Flags on/ });
  // Its marker is one of the row's: open each until the list shows it. Each opened list is waited
  // for, by its heading naming the marker's days, before it's read: a list read before it redraws
  // would send the loop on past the marker (#558).
  const markers = row.getByRole("button");
  await expect(markers.first()).toBeVisible();
  const openMarkerWith = async (words: string): Promise<void> => {
    for (let i = 0; i < (await markers.count()); i += 1) {
      const marker = markers.nth(i);
      const days = ((await marker.getAttribute("aria-label")) ?? "").replace(/^\d+ flags?, /, "");
      if ((await marker.getAttribute("aria-expanded")) !== "true") await marker.click();
      await expect(list.getByRole("heading", { level: 4 })).toHaveText(days);
      if (await list.getByText(words, { exact: true }).isVisible()) return;
    }
    throw new Error(`no marker lists ${words}`);
  };
  await openMarkerWith(said);
  const item = list.getByRole("listitem").filter({ hasText: said });
  await item.getByRole("button", { name: /^Edit the note/ }).click();
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue(said);
  await page.getByLabel("Note", { exact: true }).fill(`${said}, edited`);
  await page.getByLabel(/^Shared/).check();
  await expectAccessible(page);
  await screenshot(page, info, "timeline-flags-edit");
  await page.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Note saved." })).toBeVisible();
  // Saved shared, still on its own account's charts only.
  let after: { id: string; connection_id: string | null; shared: boolean }[] = [];
  await inDemo(async (db) => {
    const { rows } = await db.query<{ id: string; connection_id: string | null; shared: boolean }>(
      "select id, connection_id, shared from brand_notes where brand_id = $1 and body = $2",
      [DEMO_BRAND_ID, `${said}, edited`],
    );
    after = rows;
  });
  expect(after).toHaveLength(1);
  expect(after[0]?.shared).toBe(true);
  expect(after[0]?.connection_id).toBe(seeded.find((s) => s.id === after[0]?.id)?.connection_id);

  // Deleted from the chart too.
  // The row redraws with the edit once the page has it, so the search is tried until it's there.
  await expect(() => openMarkerWith(`${said}, edited`)).toPass();
  const edited = list.getByRole("listitem").filter({ hasText: `${said}, edited` });
  // Still its account's: the list names the source beside it.
  await expect(edited.getByText(/^Note · .+ · Shared$/)).toBeVisible();
  await edited.getByRole("button", { name: "Delete" }).click();
  await edited.getByRole("button", { name: "Delete it" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Note deleted." })).toBeVisible();
  await expect(list.getByText(`${said}, edited`)).toHaveCount(0);
});
