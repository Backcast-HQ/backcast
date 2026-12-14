import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot } from "./support.ts";

// Blends on the Fields page (ADR 0042, Decision 4), behind BACKCAST_SOURCED_METRICS, which the
// Playwright config turns on. Each Playwright project puts in and takes out its own blend, keyed
// e2e_<project>_…, so phone and desktop never change each other's.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const prefix = (project: string) => `e2e_${project}_`;

/** Takes out this project's blends, so other specs' pages never show them. */
const removeOwn = (project: string) =>
  inDemo((c) =>
    c.query("delete from blends where key like $1", [`${prefix(project)}%`]).then(() => undefined),
  );

/** A ratio blend made by the e2e user, logged as made, as the db helpers would store it. */
async function addRatio(project: string, label: string, userId: string): Promise<void> {
  const id = randomUUID();
  const definition = {
    kind: "ratio",
    numerator: ["spend@google-ads", "spend@meta-ads"],
    denominator: ["orders@shopify"],
    multiplier: 1,
  };
  await inDemo(async (c) => {
    await c.query(
      `insert into blends (workspace_id, id, brand_id, key, label, direction, definition, created_by, updated_by)
       values ($1, $2, $3, $4, $5, 'down', $6, $7, $7)`,
      [DEMO_WORKSPACE_ID, id, DEMO_BRAND_ID, `${prefix(project)}cpo`, label, definition, userId],
    );
    await c.query(
      `insert into blend_changes (workspace_id, id, blend_id, action, detail, changed_by)
       values ($1, $2, $3, 'created', $4, $5)`,
      [
        DEMO_WORKSPACE_ID,
        randomUUID(),
        id,
        { action: "created", blend: { label, direction: "down", definition } },
        userId,
      ],
    );
  });
}

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info.project.name);
});

test("a blend shows its value with each part, who made it, and its log", async ({
  page,
  request,
}, info) => {
  const session = (await (await request.get("/api/auth/get-session")).json()) as {
    user: { id: string };
  };
  const label = `E2E ${info.project.name} cost per order`;
  await addRatio(info.project.name, label, session.user.id);
  await page.goto(FIELDS);

  const card = page.getByRole("region", { name: label, exact: true });
  await expect(card.getByText("Blend", { exact: true })).toBeVisible();
  await expect(card.getByText(`blend.${prefix(info.project.name)}cpo`)).toBeVisible();
  const parts = card.getByRole("region", { name: `${label} parts` });
  await expect(parts.getByRole("rowheader", { name: "Numerator" })).toBeVisible();
  await expect(parts.getByRole("rowheader", { name: "Spend · Google Ads" })).toBeVisible();
  await expect(parts.getByRole("rowheader", { name: "Spend · Meta Ads" })).toBeVisible();
  await expect(parts.getByRole("rowheader", { name: "Orders · Shopify" })).toBeVisible();
  await expect(
    card.getByText("Made of: (Spend · Google Ads + Spend · Meta Ads) ÷ Orders · Shopify"),
  ).toBeVisible();
  await expect(card.locator("dl")).toContainText(/Made:.*by E2E Owner/);
  await card.getByText("Change log (1)").click();
  await expect(card.getByText(`Made “${label}” as a ratio:`, { exact: false })).toBeVisible();

  await expectAccessible(page);
  await card.scrollIntoViewIfNeeded();
  await screenshot(page, info, "blends-card-light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "blends-card-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  // Archived, it leaves the list for the archived ones, with the change logged, and comes back.
  await card.getByRole("button", { name: "Archive" }).click();
  await page.getByText(/Archived blends \(\d+\)/).click();
  await expect(card.getByRole("button", { name: "Restore" })).toBeVisible();
  await card.getByRole("button", { name: "Restore" }).click();
  await expect(card.getByRole("button", { name: "Archive" })).toBeVisible();
  await expect(card.getByText("Change log (3)")).toBeVisible();
});
