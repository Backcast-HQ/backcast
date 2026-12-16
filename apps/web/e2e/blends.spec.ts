import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot } from "./support.ts";

// Blends on the Fields page (ADR 0042, Decision 4), behind BACKCAST_SOURCED_METRICS, which the
// Playwright config turns on. Each Playwright project puts in and takes out its own blend, keyed
// e2e_blends_<project>_… and labeled "E2E blends <project> …", so phone and desktop never change
// each other's. Other specs that put in blends key and label theirs with a prefix of their own
// (e2eoffers_, e2ereport_, e2etarget_), since specs run in parallel workers, each clears only the
// blends it made, and two blends with one label would make a page's name ambiguous.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const prefix = (project: string) => `e2e_blends_${project}_`;

/** Takes out this project's blends and offers, so other specs' pages never show them. */
const removeOwn = (project: string) =>
  inDemo(async (c) => {
    // By the exact prefix: in a like pattern, `_` would match any character.
    await c.query("delete from blend_offers where starts_with(key, $1)", [prefix(project)]);
    await c.query("delete from blends where starts_with(key, $1)", [prefix(project)]);
  });

/**
 * A ready-made blend offered to the demo brand, open, as `offerReadyMadeBlends` stores one: keyed
 * per project so phone and desktop never decide each other's.
 */
async function addOffer(project: string, key: string, label: string, templateKey: string) {
  const blend = {
    key: `${prefix(project)}${key}`,
    label,
    direction: "neutral",
    definition: { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
  };
  await inDemo((c) =>
    c
      .query(
        `insert into blend_offers (workspace_id, id, brand_id, template_key, origin, key, blend)
         values ($1, $2, $3, $4, 'setup', $5, $6)`,
        [DEMO_WORKSPACE_ID, randomUUID(), DEMO_BRAND_ID, templateKey, blend.key, blend],
      )
      .then(() => undefined),
  );
}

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
  const label = `E2E blends ${info.project.name} cost per order`;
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

async function openNewBlend(page: Page) {
  await page.goto(FIELDS);
  const dialog = page.getByRole("dialog", { name: "New blend" });
  await clickUntilShown(page.getByRole("button", { name: "New blend" }), dialog);
  return dialog;
}

/** Picks a part on one side of the editor: Parts, Numerator or Denominator. */
async function addPart(dialog: ReturnType<Page["getByRole"]>, side: string, key: string) {
  await dialog.getByLabel(`${side}: add a part`).selectOption(key);
  await dialog.getByRole("group", { name: side }).getByRole("button", { name: "Add part" }).click();
}

test("a blend is built from parts, and each edit is logged", async ({ page }, info) => {
  const label = `E2E blends ${info.project.name} spend`;
  const dialog = await openNewBlend(page);
  await dialog.getByLabel("Name").fill(label);
  await expect(dialog.getByLabel("Key")).toHaveValue(`${prefix(info.project.name)}spend`);

  // Saving with no parts is held back, with the problem on the parts.
  await dialog.getByRole("button", { name: "Save blend" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/Fix the marked problems first/);
  await expect(dialog.getByText("needs at least one part")).toBeVisible();

  await addPart(dialog, "Parts", "spend@google-ads");
  // Once a part is in, the side offers only parts of its unit: amounts here, never orders.
  await expect(
    dialog.getByLabel("Parts: add a part").locator("option[value='orders@shopify']"),
  ).toHaveCount(0);
  await addPart(dialog, "Parts", "spend@meta-ads");
  await expect(dialog.getByRole("button", { name: "Remove Spend · Meta Ads" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "blends-editor-light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "blends-editor-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await dialog.getByRole("button", { name: "Save blend" }).click();
  await expect(dialog).toBeHidden();

  const card = page.getByRole("region", { name: label, exact: true });
  await expect(card.getByText("Blend", { exact: true })).toBeVisible();
  const parts = card.getByRole("region", { name: `${label} parts` });
  await expect(parts.getByRole("rowheader", { name: "Spend · Google Ads" })).toBeVisible();
  await expect(parts.getByRole("rowheader", { name: "Spend · Meta Ads" })).toBeVisible();
  await expect(card.getByText("Made of: Spend · Google Ads + Spend · Meta Ads")).toBeVisible();
  await expect(card.locator("dl")).toContainText(/Made:.*by E2E Owner/);

  // An edit is logged, newest first.
  const edit = page.getByRole("dialog", { name: `Edit ${label}` });
  await clickUntilShown(card.getByRole("button", { name: "Edit" }), edit);
  await expect(edit.getByLabel("Key")).toHaveAttribute("readonly", "");
  await edit.getByRole("button", { name: "Remove Spend · Meta Ads" }).click();
  await edit.getByRole("button", { name: "Save blend" }).click();
  await expect(edit).toBeHidden();
  await expect(parts.getByRole("rowheader", { name: "Spend · Meta Ads" })).toHaveCount(0);
  await card.getByText("Change log (2)").click();
  await expect(card.getByText("Removed Spend · Meta Ads")).toBeVisible();
  await expect(card.getByText(`Made “${label}” as a sum:`, { exact: false })).toBeVisible();
  await expectAccessible(page);
});

test("a ratio divides one sum by another, and a template copies into a brand", async ({
  page,
}, info) => {
  const label = `E2E blends ${info.project.name} cost per order`;
  const dialog = await openNewBlend(page);
  await dialog.getByLabel("Name").fill(label);
  await dialog.getByLabel("A ratio").check();
  await addPart(dialog, "Numerator", "spend@google-ads");
  await addPart(dialog, "Numerator", "spend@meta-ads");
  await addPart(dialog, "Denominator", "orders@shopify");
  await dialog.getByLabel("Good news is").selectOption("down");
  await dialog.getByRole("button", { name: "Save blend" }).click();
  await expect(dialog).toBeHidden();

  const card = page.getByRole("region", { name: label, exact: true });
  const parts = card.getByRole("region", { name: `${label} parts` });
  await expect(parts.getByRole("rowheader", { name: "Numerator" })).toBeVisible();
  await expect(parts.getByRole("rowheader", { name: "Orders · Shopify" })).toBeVisible();
  await expect(
    card.getByText("Made of: (Spend · Google Ads + Spend · Meta Ads) ÷ Orders · Shopify"),
  ).toBeVisible();

  // Saved as a template, it's offered to every brand; this brand has its key already.
  await card.getByRole("button", { name: "Save as template" }).click();
  await expect(page.getByText(`${label} is now a template every brand can add.`)).toBeVisible();
  const templates = page.getByRole("dialog", { name: "Add a blend from a template" });
  await clickUntilShown(page.getByRole("button", { name: "From a template" }), templates);
  await expect(
    templates.getByText(`This brand has blend.${prefix(info.project.name)}cost_per_order`),
  ).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "blends-templates");
  await templates.getByRole("button", { name: "Close" }).click();

  // With the brand's own archived and gone, the template adds a copy.
  await inDemo((c) =>
    c
      .query("delete from blends where brand_id is not null and key = $1", [
        `${prefix(info.project.name)}cost_per_order`,
      ])
      .then(() => undefined),
  );
  await page.reload();
  await clickUntilShown(page.getByRole("button", { name: "From a template" }), templates);
  await templates.getByRole("button", { name: `Add ${label}` }).click();
  await expect(templates).toBeHidden();
  await expect(page.getByRole("region", { name: label, exact: true })).toBeVisible();
});

test("a ready-made blend is only offered, with its parts, until someone accepts or declines it", async ({
  page,
}, info) => {
  const project = info.project.name;
  const accepted = `E2E blends ${project} total ad spend`;
  const declined = `E2E blends ${project} other spend`;
  await addOffer(project, "offered_spend", accepted, "total-ad-spend");
  await addOffer(project, "declined_spend", declined, "total-ad-spend");
  await page.goto(FIELDS);

  const offers = page.getByRole("region", { name: "Ready-made blends" });
  await expect(offers.getByText("Backcast doesn't add sources together on its own.")).toBeVisible();
  const parts = offers.getByRole("region", { name: `${accepted} parts` });
  await expect(parts.getByRole("rowheader", { name: "Spend · Google Ads" })).toBeVisible();
  await expect(parts.getByRole("rowheader", { name: "Spend · Meta Ads" })).toBeVisible();
  // Offered, it's no blend yet.
  await expect(page.getByRole("region", { name: accepted, exact: true })).toHaveCount(0);

  await expectAccessible(page);
  await offers.scrollIntoViewIfNeeded();
  await screenshot(page, info, "blends-offers-light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "blends-offers-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  // Declined, it's gone, and recorded.
  await offers.getByRole("button", { name: `Decline ${declined}` }).click();
  await expect(page.getByText(`${declined} declined.`)).toBeVisible();
  await expect(offers.getByRole("button", { name: `Decline ${declined}` })).toHaveCount(0);

  // Accepted, it's the brand's own blend, made by this member, from its template.
  await offers.getByRole("button", { name: `Accept ${accepted}` }).click();
  const card = page.getByRole("region", { name: accepted, exact: true });
  await expect(card.getByText("From the Total ad spend template")).toBeVisible();
  await expect(card.locator("dl")).toContainText(/Made:.*by E2E Owner/);
  await expect(card.getByText("Made of: Spend · Google Ads + Spend · Meta Ads")).toBeVisible();
  await expectAccessible(page);

  const statuses: string[] = [];
  await inDemo(async (c) => {
    const { rows } = await c.query<{ key: string; status: string }>(
      "select key, status from blend_offers where starts_with(key, $1) order by key",
      [prefix(project)],
    );
    statuses.push(...rows.map((r) => `${r.key.slice(prefix(project).length)} ${r.status}`));
  });
  expect(statuses).toEqual(["declined_spend declined", "offered_spend accepted"]);
});

/** An engagement per project holding a target on a blend, so the blend can't be deleted. */
const HOLDING = {
  phone: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0761",
  desktop: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0762",
} as const;
const holding = (project: string) => HOLDING[project === "phone" ? "phone" : "desktop"];

test("a blend nothing reads can be deleted, and one a target reads can't", async ({
  page,
}, info) => {
  const project = info.project.name;
  const free = `E2E blends ${project} spare spend`;
  const held = `E2E blends ${project} held spend`;
  const definition = { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] };
  await inDemo(async (c) => {
    await c.query("delete from engagements where id = $1", [holding(project)]);
    for (const [key, label] of [
      ["spare", free],
      ["held", held],
    ] as const) {
      await c.query(
        `insert into blends (workspace_id, id, brand_id, key, label, direction, definition)
         values ($1, $2, $3, $4, $5, 'neutral', $6)`,
        [
          DEMO_WORKSPACE_ID,
          randomUUID(),
          DEMO_BRAND_ID,
          `${prefix(project)}${key}`,
          label,
          definition,
        ],
      );
    }
    await c.query(
      `insert into engagements (workspace_id, id, brand_id, name) values ($1, $2, $3, $4)`,
      [DEMO_WORKSPACE_ID, holding(project), DEMO_BRAND_ID, `E2E holding (${project})`],
    );
    await c.query(
      `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
       values ($1, $2, $3, $4, $5, 'stay_below', 'month', 'brand')`,
      [
        DEMO_WORKSPACE_ID,
        randomUUID(),
        DEMO_BRAND_ID,
        holding(project),
        `blend.${prefix(project)}held`,
      ],
    );
  });
  try {
    await page.goto(FIELDS);
    const heldCard = page.getByRole("region", { name: held, exact: true });
    await expect(
      heldCard.getByText(
        `It can't be deleted while a target on “E2E holding (${project})” reads it`,
      ),
    ).toBeVisible();
    await expect(heldCard.getByRole("button", { name: "Delete blend" })).toHaveCount(0);

    const freeCard = page.getByRole("region", { name: free, exact: true });
    await clickUntilShown(
      freeCard.getByRole("button", { name: "Delete blend" }),
      freeCard.getByText(`Delete ${free} and its change log? Nothing reads it.`),
    );
    await expectAccessible(page);
    await freeCard.scrollIntoViewIfNeeded();
    await screenshot(page, info, "blends-delete-light", { fullPage: false });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await expectAccessible(page);
    await screenshot(page, info, "blends-delete-dark", { fullPage: false });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));

    await freeCard.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText(`${free} is deleted.`)).toBeVisible();
    await expect(page.getByRole("region", { name: free, exact: true })).toHaveCount(0);
  } finally {
    await inDemo(async (c) => {
      await c.query("delete from engagements where id = $1", [holding(project)]);
    });
  }
});
