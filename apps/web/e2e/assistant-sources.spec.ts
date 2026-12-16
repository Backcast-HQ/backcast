import { expect, test, type Page } from "@playwright/test";
import { startFakeOpenAI, type FakeOpenAI } from "./fake-openai.ts";
import {
  clearDemoAiSettings,
  DEMO_BRAND_ID,
  makeDemoAdmin,
  withAiSettingsLock,
} from "./fixtures.ts";
import {
  clickUntilShown,
  expectAccessible,
  screenshot,
  toast,
  useTheme,
  type Theme,
} from "./support.ts";

// The assistant with metrics by source (ADR 0042, step 8). The stand-in model `e2e-sum` reads the
// demo brand's Google Ads and Meta Ads spend, adds the two, and states the sum as ad spend: a number
// made by adding sources, which Backcast never does on its own. The check marks it, and says why.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
let fake: FakeOpenAI;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
  fake = await startFakeOpenAI();
});

test.afterAll(async () => {
  await fake?.close();
});

/** Sets the workspace up to answer with the stand-in's `e2e-sum` model. */
async function setUpSumModel(page: Page) {
  await page.goto("/w/demo/settings/ai");
  await page
    .getByRole("region", { name: "Provider" })
    .getByRole("button", { name: "Set up" })
    .click();
  const form = page.getByRole("dialog").getByRole("form", { name: "AI provider settings" });
  await form.getByLabel("Provider").selectOption({ label: "OpenAI-compatible" });
  await form.getByLabel("Base URL").fill(fake.baseUrl);
  await form.getByLabel("Model").fill("e2e-sum");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(toast(page)).toHaveText("Saved the AI settings.");
}

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`marks a number made by adding sources, in ${theme} mode`, async ({ page }, info) => {
    await withAiSettingsLock(async () => {
      await clearDemoAiSettings();
      await useTheme(page, theme);
      await setUpSumModel(page);
      await page.goto(BRAND);
      const chat = page.getByRole("dialog", { name: "Assistant" });
      // A click before the page has hydrated does nothing on `next dev`: click until it opens.
      await clickUntilShown(page.getByRole("button", { name: "Assistant", exact: true }), chat);
      const asked = fake.systems.length;
      const form = chat.getByRole("form", { name: "Ask the assistant" });
      await form
        .getByRole("textbox")
        .fill(`What did we spend on ads last month? (${info.project.name}, ${theme})`);
      await form.getByRole("button", { name: "Ask" }).click();

      const answer = chat.getByRole("article", { name: "Answer, written by AI" });
      await expect(answer).toContainText("on ads last month.", { timeout: 60_000 });
      // The number traces to a sum of two sources: marked, with why.
      const mark = answer.locator("mark");
      await expect(mark).toHaveCount(1);
      await expect(mark).toContainText(/^\$\d/);
      await expect(mark).toContainText("(combines sources)");
      await expect(answer).toContainText(
        "1 number combines different sources, which Backcast never does on its own.",
      );
      // The model was told the rules on sources.
      const system = fake.systems.slice(asked)[0] ?? "";
      expect(system).toContain("Backcast never adds sources together on its own");
      await expectAccessible(page);
      await screenshot(page, info, `assistant-sources-${theme}`, { fullPage: false });
      await chat.getByRole("button", { name: "Delete" }).click();
      const dialog = page.getByRole("dialog", { name: "Delete this conversation?" });
      await dialog.getByRole("button", { name: "Delete" }).click();
      await expect(dialog).toBeHidden();
    });
  });
}
