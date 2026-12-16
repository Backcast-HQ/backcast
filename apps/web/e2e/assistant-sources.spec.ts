import { randomUUID } from "node:crypto";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { startFakeOpenAI, type FakeOpenAI } from "./fake-openai.ts";
import {
  clearDemoAiSettings,
  DEMO_BRAND_ID,
  DEMO_WORKSPACE_ID,
  inDemo,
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

// The assistant with metrics by source (ADR 0042, step 8), behind BACKCAST_SOURCED_METRICS, which
// the Playwright config turns on. Each Playwright project puts in a blend of the demo brand's ad
// spend, keyed e2eassist_<project>_… (a prefix no other spec clears), and the stand-in model
// `e2e-blend` reads it and states its number as plain ad spend, without calling it the team's
// blend: the check marks it, and says why.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const prefix = (info: TestInfo) => `e2eassist_${project(info)}_`;
let fake: FakeOpenAI;

const removeOwn = (info: TestInfo) =>
  inDemo(async (c) => {
    await c.query("delete from blends where starts_with(key, $1)", [prefix(info)]);
  });

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
  fake = await startFakeOpenAI();
});

test.afterAll(async () => {
  await fake?.close();
});

// eslint-disable-next-line no-empty-pattern
test.beforeEach(async ({}, info) => {
  await removeOwn(info);
  await inDemo(async (c) => {
    await c.query(
      `insert into blends (workspace_id, id, brand_id, key, label, direction, definition)
       values ($1, $2, $3, $4, $5, 'neutral', $6)`,
      [
        DEMO_WORKSPACE_ID,
        randomUUID(),
        DEMO_BRAND_ID,
        `${prefix(info)}spend`,
        `E2E assistant ${project(info)} ad spend`,
        { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
      ],
    );
  });
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

/** Sets the workspace up to answer with the stand-in's `e2e-blend` model. */
async function setUpBlendModel(page: Page) {
  await page.goto("/w/demo/settings/ai");
  await page
    .getByRole("region", { name: "Provider" })
    .getByRole("button", { name: "Set up" })
    .click();
  const form = page.getByRole("dialog").getByRole("form", { name: "AI provider settings" });
  await form.getByLabel("Provider").selectOption({ label: "OpenAI-compatible" });
  await form.getByLabel("Base URL").fill(fake.baseUrl);
  await form.getByLabel("Model").fill("e2e-blend");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(toast(page)).toHaveText("Saved the AI settings.");
}

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`marks a blend's number stated as plain ad spend, in ${theme} mode`, async ({
    page,
  }, info) => {
    await withAiSettingsLock(async () => {
      await clearDemoAiSettings();
      await useTheme(page, theme);
      await setUpBlendModel(page);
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
      // The number traces to the blend, but isn't called the team's blend: marked, with why.
      const mark = answer.locator("mark");
      await expect(mark).toHaveCount(1);
      await expect(mark).toContainText(/^\$\d/);
      await expect(mark).toContainText("(a blend, not named as one)");
      await expect(answer).toContainText(
        "1 number is your team's blend, but the answer doesn't call it a blend with its parts' sources.",
      );
      // The model was told the rules on sources.
      const system = fake.systems.slice(asked)[0] ?? "";
      expect(system).toContain("Backcast never adds sources together on its own");
      await expectAccessible(page);
      await screenshot(page, info, `assistant-blend-${theme}`, { fullPage: false });
      await chat.getByRole("button", { name: "Delete" }).click();
      const dialog = page.getByRole("dialog", { name: "Delete this conversation?" });
      await dialog.getByRole("button", { name: "Delete" }).click();
      await expect(dialog).toBeHidden();
    });
  });
}
