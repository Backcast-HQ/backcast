import { expect, test, type Page } from "@playwright/test";
import { DRAFT_ANSWER, startFakeOpenAI, type FakeOpenAI } from "./fake-openai.ts";
import {
  clearDemoAiSettings,
  DEMO_BRAND_ID,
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
const removeOwn = (project: string) =>
  inDemo(async (c) => {
    await c.query("delete from custom_metrics where starts_with(key, $1)", [prefix(project)]);
    await c.query("delete from lookup_tables where key = $1", [lookupKey(project)]);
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
  await expect(toast(page)).toHaveText("Saved the AI settings.");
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
    await expect(page).toHaveURL(/\/fields\?draft=/);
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
    await expect(toast(page)).toHaveText(`${label} accepted and added.`);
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
    await expect(card.getByRole("status")).toHaveText("Discarded.");
    await page.goto(`${BRAND}/fields`);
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
    await expect(page).toHaveURL(/\/fields\?draft=.*#lookups$/);
    await expect(chat).toBeHidden();
    const draft = page.getByRole("region", { name: label, exact: true });
    await expect(draft).toContainText("AI draft by e2e-draft");
    await expect(draft.getByLabel("Name, row 1")).toHaveValue("Lead form");
    await draft.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText(`${label} accepted and made.`);
    await expect(
      page.getByRole("region", { name: label, exact: true }).getByText("Change log (1)"),
    ).toBeVisible();
  });
});
