import { randomUUID } from "node:crypto";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The Overview's card of ready-made blends (ADR 0042), behind BACKCAST_SOURCED_METRICS, which the
// Playwright config turns on. Each Playwright project offers the demo brand a blend of its own,
// keyed e2eoffers_<project>_…, so phone and desktop never decide each other's, and its key isn't a
// ready-made blend's, so accepting it never changes the demo's Dashboard for other specs. The prefix
// is this spec's own: specs run in parallel workers, and each clears only the blends it made.
const OVERVIEW = `/w/demo/b/${DEMO_BRAND_ID}`;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const prefix = (info: TestInfo) => `e2eoffers_${project(info)}_`;
const label = (info: TestInfo) => `E2E offers ${project(info)} total ad spend`;

const removeOwn = (info: TestInfo) =>
  inDemo(async (c) => {
    // By the exact prefix: in a like pattern, `_` would match any character.
    await c.query("delete from blend_offers where starts_with(key, $1)", [prefix(info)]);
    await c.query("delete from blends where starts_with(key, $1)", [prefix(info)]);
  });

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
  const blend = {
    key: `${prefix(info)}offer`,
    label: label(info),
    direction: "neutral",
    definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
  };
  await inDemo((c) =>
    c
      .query(
        `insert into blend_offers (workspace_id, id, brand_id, template_key, origin, key, blend)
         values ($1, $2, $3, 'total-ad-spend', 'setup', $4, $5)`,
        [DEMO_WORKSPACE_ID, randomUUID(), DEMO_BRAND_ID, blend.key, blend],
      )
      .then(() => undefined),
  );
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

/** This project's offer on the Overview's card. */
const offerOf = (page: Page, info: TestInfo) =>
  page
    .getByRole("region", { name: "Ready-made blends" })
    .getByRole("listitem", { name: label(info) });

for (const theme of ["light", "dark"] as const) {
  test(`the Overview offers ready-made blends with their parts, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(OVERVIEW);
    const offer = offerOf(page, info);
    await expect(offer.getByText("Offered", { exact: true })).toBeVisible();
    const parts = offer.getByRole("region", { name: `${label(info)} parts` });
    await expect(parts.getByRole("rowheader", { name: "Spend · Google Ads" })).toBeVisible();
    await expect(parts.getByRole("rowheader", { name: "Spend · Meta Ads" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Fields" }).first()).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `overview-offers-${theme}`, { fullPage: false });
  });
}

test("an offer accepted on the Overview is a blend, and a declined one is gone", async ({
  page,
}, info) => {
  await page.goto(OVERVIEW);
  const offer = offerOf(page, info);
  // A click before the page has hydrated does nothing on `next dev`: click until it's gone.
  const decide = async (button: string) =>
    expect(async () => {
      if ((await offer.count()) > 0) {
        await offer.getByRole("button", { name: `${button} ${label(info)}` }).click({
          timeout: 2_000,
        });
      }
      await expect(offer).toHaveCount(0, { timeout: 3_000 });
    }).toPass({ timeout: 40_000 });
  await decide("Decline");
  // Opened again, as a new source would, to accept it this time.
  await inDemo((c) =>
    c
      .query(
        "update blend_offers set status = 'open', decided_at = null, decided_by = null where key = $1",
        [`${prefix(info)}offer`],
      )
      .then(() => undefined),
  );
  await page.reload();
  await expect(offer).toHaveCount(1);
  await decide("Accept");
  let made: unknown[] = [];
  await inDemo(async (c) => {
    made = (
      await c.query("select template_key from blends where key = $1", [`${prefix(info)}offer`])
    ).rows;
  });
  expect(made).toEqual([{ template_key: "total-ad-spend" }]);
});
