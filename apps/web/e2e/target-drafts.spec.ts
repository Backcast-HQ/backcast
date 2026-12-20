import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, toast, useTheme } from "./support.ts";

// Target drafts on an engagement's page (ADR 0037): a draft the assistant made, seeded here as its
// own row, opens in the target form filled in, beside what the metric did last month. Nothing is
// added until it's accepted, a shared draft still needs the box ticked, and a discarded one adds
// nothing. Each test puts in an engagement of its own, named E2E target draft…, taken out after.
const NAME = "E2E target draft";
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");

const removeOwn = (info: TestInfo) =>
  inDemo(async (c) => {
    await c.query("delete from engagements where workspace_id = $1 and name like $2", [
      DEMO_WORKSPACE_ID,
      `${NAME} ${project(info)}%`,
    ]);
  });

async function e2eUser(request: APIRequestContext): Promise<string> {
  const session = (await (await request.get("/api/auth/get-session")).json()) as {
    user?: { id?: string };
  } | null;
  const id = session?.user?.id;
  if (!id) throw new Error("the e2e user isn't signed in");
  return id;
}

/** An engagement of the demo brand from November on, and its page. */
async function seedEngagement(info: TestInfo, part: string): Promise<{ id: string; url: string }> {
  const id = randomUUID();
  await inDemo(async (c) => {
    await c.query(
      `insert into engagements (workspace_id, id, brand_id, name, starts_on)
       values ($1, $2, $3, $4, '2026-11-01')`,
      [DEMO_WORKSPACE_ID, id, DEMO_BRAND_ID, `${NAME} ${project(info)} ${part}`],
    );
  });
  return { id, url: `/w/demo/b/${DEMO_BRAND_ID}/engagements/${id}` };
}

/** Stores an open target draft for the e2e user, as the assistant's tool would. */
async function seedDraft(
  userId: string,
  payload: Record<string, unknown>,
  summary: string,
  flagged: { field: string; text: string; start: number; end: number }[] = [],
): Promise<string> {
  const id = randomUUID();
  await inDemo(async (c) => {
    await c.query("select set_config('app.user_id', $1, true)", [userId]);
    await c.query(
      `insert into ai_drafts (workspace_id, id, brand_id, created_by, source, kind, payload, summary,
         checks, provider, model, prompt_version)
       values ($1, $2, $3, $4, 'assistant', 'target', $5::jsonb, $6, $7::jsonb,
         'openai_compatible', 'e2e-draft', 'e2e')`,
      [
        DEMO_WORKSPACE_ID,
        id,
        DEMO_BRAND_ID,
        userId,
        JSON.stringify(payload),
        summary,
        JSON.stringify({ checked: flagged.length, flagged }),
      ],
    );
  });
  return id;
}

const target = (engagementId: string) => ({
  engagement_id: engagementId,
  reads: "brand",
  metric_key: "spend@meta-ads",
  rule: "stay_below",
  period: "month",
  value: "9000",
  valid_from: "2026-12-01",
  visibility: "internal",
  primary: false,
});

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

for (const theme of ["light", "dark"] as const) {
  test(`a target drafted by AI is added only once it's accepted, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const user = await e2eUser(request);
    const engagement = await seedEngagement(info, theme);
    const id = await seedDraft(
      user,
      target(engagement.id),
      "Keeps Meta's spend under 9000 a month, as November's ran close to it.",
      [{ field: "summary", text: "9000", start: 25, end: 29 }],
    );
    await page.goto(`${engagement.url}?draft=${id}#targets`);
    const panel = page.getByRole("region", { name: /Stay below \$9,000 spend from Meta Ads/ });
    await expect(panel).toContainText("AI draft by e2e-draft");
    await expect(panel).toContainText("1 number couldn't be checked against the data.");
    await expect(panel).toContainText("Last month:");
    await expect(panel).toContainText("Drafted as internal: your team only.");
    await expect(panel.getByLabel("Value", { exact: true })).toHaveValue("9000");
    await expect(panel.getByLabel("From", { exact: true })).toHaveValue("2026-12-01");
    await expect(panel.getByLabel("Rule", { exact: true })).toHaveValue("stay_below");
    // Nothing is added yet.
    const list = page.getByRole("list", { name: "Targets" });
    await expect(list).toHaveCount(0);
    await panel.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `target-draft-${theme}`, { fullPage: false });

    await panel.getByLabel("Value", { exact: true }).fill("9500");
    await panel.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText("Target added.");
    await expect(panel).toBeHidden();
    await expect(page).not.toHaveURL(/draft=/);
    await expect(list).toContainText("Stay below $9,500 spend from Meta Ads each month");
    await expect(list.getByText("Internal", { exact: true })).toBeVisible();
    await expect(page.getByText("That draft is gone")).toHaveCount(0);
  });
}

test("a target drafted as shared needs the box ticked before it's accepted", async ({
  page,
  request,
}, info) => {
  const user = await e2eUser(request);
  const engagement = await seedEngagement(info, "shared");
  const id = await seedDraft(
    user,
    { ...target(engagement.id), visibility: "shared", primary: true },
    "A shared spend ceiling for the client.",
  );
  await page.goto(`${engagement.url}?draft=${id}#targets`);
  const panel = page.getByRole("region", { name: /Stay below \$9,000 spend from Meta Ads/ });
  await expect(panel).toContainText("Drafted as shared");
  await panel.getByRole("button", { name: "Accept" }).click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Tick the box to confirm this target will be shared.",
  );
  await panel.getByRole("checkbox", { name: /I understand it will show in reports/ }).check();
  await panel.getByRole("button", { name: "Accept" }).click();
  await expect(toast(page)).toHaveText("Target added.");
  const list = page.getByRole("list", { name: "Targets" });
  await expect(list.getByText("Shared", { exact: true })).toBeVisible();
  await expect(list.getByText("Primary", { exact: true })).toBeVisible();
});

test("a discarded target draft adds nothing", async ({ page, request }, info) => {
  const user = await e2eUser(request);
  const engagement = await seedEngagement(info, "gone");
  const id = await seedDraft(user, target(engagement.id), "A spend ceiling.");
  await page.goto(`${engagement.url}?draft=${id}#targets`);
  const panel = page.getByRole("region", { name: /Stay below \$9,000 spend from Meta Ads/ });
  await panel.getByRole("button", { name: "Discard draft" }).click();
  await expect(toast(page)).toHaveText("Draft discarded.");
  await expect(panel).toBeHidden();
  await page.goto(`${engagement.url}?draft=${id}`);
  await expect(page.getByText("That draft is gone")).toBeVisible();
  await expect(page.getByRole("list", { name: "Targets" })).toHaveCount(0);
});

test("a link to the targets clears the phone's sticky header", async ({ page, request }, info) => {
  const user = await e2eUser(request);
  const engagement = await seedEngagement(info, "anchor");
  const id = await seedDraft(user, target(engagement.id), "A spend ceiling.");
  await page.goto(`${engagement.url}?draft=${id}#targets`);
  const card = page.locator("#targets");
  await expect(card.getByRole("region", { name: /Stay below \$9,000/ })).toBeVisible();
  // The header bar shows on phone only (lg:hidden); on desktop nothing sits over the page.
  const bar = page.locator("header").filter({ visible: true }).first();
  const bottom = (await bar.count()) > 0 ? ((await bar.boundingBox())?.height ?? 0) : 0;
  await expect.poll(async () => (await card.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(bottom);
  if (project(info) === "phone") {
    // The card sits below the fold on phone, so the link did scroll and the check above means something.
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }
});
