import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DRAFT_ANSWER, startFakeOpenAI, type FakeOpenAI } from "./fake-openai.ts";
import {
  clearDemoAiSettings,
  DEMO_BRAND_ID,
  DEMO_WORKSPACE_ID,
  inDemo,
  makeDemoAdmin,
  withAiSettingsLock,
} from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot, toast } from "./support.ts";

// The assistant's custom metric drafts (ADR 0037): an admin asks, the stand-in model drafts from
// the cost per click template, the answer's card opens the draft on the Fields page, and nothing
// is added until the person accepts it in the builder. Each Playwright project keys its metrics
// e2edrafts_<project>_…, so phone and desktop never meet.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const prefix = (project: string) => `e2edrafts_${project}_`;
let fake: FakeOpenAI;

const lookupKey = (project: string) => `e2eld_${project}_assistant`;
const fieldKey = (project: string) => `e2efda_${project}`;
const engagementName = (project: string) => `E2E assistant target ${project}`;
const removeOwn = (project: string) =>
  inDemo(async (c) => {
    await c.query("delete from custom_metrics where starts_with(key, $1)", [prefix(project)]);
    await c.query("delete from lookup_tables where key = $1", [lookupKey(project)]);
    await c.query("delete from custom_dimensions where workspace_id = $1 and key = $2", [
      DEMO_WORKSPACE_ID,
      fieldKey(project),
    ]);
    await c.query("delete from engagements where workspace_id = $1 and name = $2", [
      DEMO_WORKSPACE_ID,
      engagementName(project),
    ]);
  });

test.beforeAll(async () => {
  fake = await startFakeOpenAI();
});

test.afterAll(async () => {
  await fake?.close();
});

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info.project.name);
});

/** Sets the workspace up to answer with the stand-in's `e2e-draft` model. */
async function setUpDraftModel(page: Page) {
  await page.goto("/w/demo/settings/ai");
  await page
    .getByRole("region", { name: "Provider" })
    .getByRole("button", { name: "Set up" })
    .click();
  const form = page.getByRole("dialog").getByRole("form", { name: "AI provider settings" });
  await form.getByLabel("Provider").selectOption({ label: "OpenAI-compatible" });
  await form.getByLabel("Base URL").fill(fake.baseUrl);
  await form.getByLabel("Model").fill("e2e-draft");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(toast(page)).toHaveText("AI settings saved.");
}

/** Asks the assistant on the brand's page, and waits for the answer. */
async function askForDraft(page: Page, key: string, words = "Draft a cost per click metric as") {
  await page.goto(BRAND);
  const chat = page.getByRole("dialog", { name: "Assistant" });
  await clickUntilShown(page.getByRole("button", { name: "Assistant", exact: true }), chat);
  const form = chat.getByRole("form", { name: "Ask the assistant" });
  await form.getByRole("textbox").fill(`${words} ${key}`);
  await form.getByRole("button", { name: "Ask" }).click();
  await expect(chat.getByText(DRAFT_ANSWER)).toBeVisible({ timeout: 60_000 });
  return chat;
}

test("a draft from the assistant is added only once it's accepted on the Fields page", async ({
  page,
}, info) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await setUpDraftModel(page);
    const key = `${prefix(info.project.name)}cpc`;
    const label = `E2E drafts ${key}`;
    const chat = await askForDraft(page, key);
    const card = chat.getByRole("region", { name: `AI draft: ${label}` });
    await expect(card).toContainText("AI draft · custom metric");
    await expect(card).toContainText("Cost per click on Google Ads");
    await expectAccessible(page);
    await screenshot(page, info, "assistant-draft-card", { fullPage: false });

    // Nothing is added yet: Open goes to the Fields page's panel.
    await card.getByRole("link", { name: "Open" }).click();
    // It lands on the Custom metrics tab, with the draft open.
    await expect(page).toHaveURL(/\/fields\?tab=metrics&draft=/);
    await expect(
      page
        .getByRole("navigation", { name: "Fields sections" })
        .getByRole("link", { name: "Custom metrics" }),
    ).toHaveAttribute("aria-current", "page");
    // Opening it closes the chat, so the draft isn't behind it.
    await expect(chat).toBeHidden();
    const panel = page.getByRole("region", { name: label, exact: true });
    await expect(panel).toContainText("AI draft by e2e-draft");
    await expect(page.getByRole("heading", { name: label, level: 3 })).toHaveCount(1);
    await expectAccessible(page);
    await screenshot(page, info, "fields-metric-draft", { fullPage: false });

    // Review and accept opens the builder filled in; Accept adds it.
    await panel.getByRole("button", { name: "Review and accept" }).click();
    const dialog = page.getByRole("dialog", { name: "Review the draft" });
    await expect(dialog.getByLabel("Name")).toHaveValue(label);
    await expect(dialog.getByLabel("Key")).toHaveValue(key);
    await expectAccessible(page);
    await dialog.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText(`Metric “${label}” accepted and added.`);
    // The draft is accepted: its panel goes, and the metric is the brand's.
    await expect(page.getByText("That draft is gone")).toBeVisible();
    await expect(page.getByRole("button", { name: "Review and accept" })).toHaveCount(0);
  });
});

test("a discarded draft adds nothing", async ({ page }, info) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await setUpDraftModel(page);
    const key = `${prefix(info.project.name)}gone`;
    const chat = await askForDraft(page, key);
    const card = chat.getByRole("region", { name: `AI draft: E2E drafts ${key}` });
    await card.getByRole("button", { name: "Discard" }).click();
    await expect(toast(page)).toHaveText("Draft discarded.");
    await expect(card.getByText("Discarded.", { exact: true })).toBeVisible();
    await page.goto(`${BRAND}/fields?tab=metrics`);
    await expect(page.getByText(`E2E drafts ${key}`)).toHaveCount(0);
  });
});

test("a lookup drafted by the assistant opens in the lookup card, made only once accepted", async ({
  page,
}, info) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await setUpDraftModel(page);
    const key = lookupKey(info.project.name);
    const label = `E2E drafts ${key}`;
    const chat = await askForDraft(page, key, "Name the funnel's events in a lookup keyed");
    const card = chat.getByRole("region", { name: `AI draft: ${label}` });
    await expect(card).toContainText("AI draft · lookup");
    await expect(card).toContainText("Names the two events the funnel reads most.");
    await expectAccessible(page);
    await screenshot(page, info, "assistant-lookup-draft-card-light", { fullPage: false });
    await page.emulateMedia({ colorScheme: "dark" });
    await expectAccessible(page);
    await screenshot(page, info, "assistant-lookup-draft-card-dark", { fullPage: false });
    await page.emulateMedia({ colorScheme: "light" });

    await card.getByRole("link", { name: "Open" }).click();
    await expect(page).toHaveURL(/\/fields\?tab=lookups&draft=.*#lookups$/);
    await expect(chat).toBeHidden();
    const draft = page.getByRole("region", { name: label, exact: true });
    await expect(draft).toContainText("AI draft by e2e-draft");
    await expect(draft.getByLabel("Name, row 1")).toHaveValue("Lead form");
    await draft.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText(`Lookup “${label}” accepted and made.`);
    await expect(
      page.getByRole("region", { name: label, exact: true }).getByText("Change log (1)"),
    ).toBeVisible();
  });
});

test("a field drafted by the assistant opens in the field editor, added only once accepted", async ({
  page,
}, info) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await setUpDraftModel(page);
    const key = fieldKey(info.project.name);
    const label = `E2E drafts ${key}`;
    const chat = await askForDraft(page, key, "Sort the campaigns by channel in a field keyed");
    const card = chat.getByRole("region", { name: `AI draft: ${label}` });
    await expect(card).toContainText("AI draft · field");
    await expect(card).toContainText(
      "Sorts campaigns into brand search, paid social and the rest.",
    );
    await expectAccessible(page);
    await screenshot(page, info, "assistant-field-draft-card-light", { fullPage: false });
    await page.emulateMedia({ colorScheme: "dark" });
    await expectAccessible(page);
    await screenshot(page, info, "assistant-field-draft-card-dark", { fullPage: false });
    await page.emulateMedia({ colorScheme: "light" });

    await card.getByRole("link", { name: "Open" }).click();
    await expect(page).toHaveURL(/\/fields\?draft=.*#field-draft$/);
    await expect(chat).toBeHidden();
    const panel = page.getByRole("region", { name: `New field: ${label}`, exact: true });
    await expect(panel).toContainText("AI draft by e2e-draft");
    await expect(page.getByRole("region", { name: label, exact: true })).toHaveCount(0);
    await panel.getByRole("button", { name: "Review and accept" }).click();
    const editor = page.getByRole("dialog", { name: "Review the draft" });
    await expect(editor.getByLabel("Key", { exact: true })).toHaveValue(key);
    await editor.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText(`Field “${label}” accepted and added.`);
    await expect(page.getByRole("region", { name: label, exact: true })).toBeVisible();
  });
});

test("a target drafted by the assistant opens on its engagement, added only once accepted", async ({
  page,
}, info) => {
  const engagement = randomUUID();
  await inDemo(async (c) => {
    await c.query(
      `insert into engagements (workspace_id, id, brand_id, name, starts_on)
       values ($1, $2, $3, $4, '2026-11-01')`,
      [DEMO_WORKSPACE_ID, engagement, DEMO_BRAND_ID, engagementName(info.project.name)],
    );
  });
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await setUpDraftModel(page);
    const chat = await askForDraft(page, engagement, "Set a Meta spend ceiling on engagement");
    const card = chat.getByRole("region", { name: /^AI draft: Stay below \$9,000 spend/ });
    await expect(card).toContainText("AI draft · target");
    await expect(card).toContainText("A ceiling on Meta's spend, as last month ran high.");
    await expectAccessible(page);
    await screenshot(page, info, "assistant-target-draft-card-light", { fullPage: false });
    await page.emulateMedia({ colorScheme: "dark" });
    await expectAccessible(page);
    await screenshot(page, info, "assistant-target-draft-card-dark", { fullPage: false });
    await page.emulateMedia({ colorScheme: "light" });

    await card.getByRole("link", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp(`/engagements/${engagement}\\?draft=.*#targets$`));
    await expect(chat).toBeHidden();
    const draft = page.getByRole("region", { name: /Stay below \$9,000 spend from Meta Ads/ });
    await expect(draft).toContainText("AI draft by e2e-draft");
    await expect(draft).toContainText("Drafted as internal: your team only.");
    await draft.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText("Target added.");
    await expect(page.getByRole("list", { name: "Targets" })).toContainText(
      "Stay below $9,000 spend from Meta Ads each month",
    );
  });
});
